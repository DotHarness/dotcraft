using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions;
using DotCraft.Tools;

namespace DotCraft.AppServer;

public sealed partial class WireDynamicToolProxy
{
    private readonly ConcurrentDictionary<string, string> _sourceThreads = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<PendingCall, byte> _pending = new();

    public bool TryForkThreadBinding(string parentThreadId, string childThreadId)
    {
        _sourceThreads[childThreadId] = parentThreadId;
        return true;
    }

    internal void ClearForkThreadBinding(string threadId) =>
        _sourceThreads.TryRemove(threadId, out _);

    public Task OnThreadDeletingAsync(SessionThread thread, CancellationToken cancellationToken = default)
    {
        _sourceThreads.TryRemove(thread.Id, out _);
        return Task.CompletedTask;
    }

    internal void ReplayPendingCalls(string threadId, AppServerConnection connection, IAppServerTransport transport)
    {
        foreach (var call in _pending.Keys.Where(call => call.ThreadIds.Contains(threadId)))
            _ = OfferAsync(call, connection, transport);
    }

    private async ValueTask<RuntimeDynamicToolCallResult> InvokeAsync(
        ThreadDynamicToolDeclaration spec,
        ToolInvocationContext execution,
        JsonObject arguments,
        CancellationToken cancellationToken)
    {
        using var settled = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var call = new PendingCall(
            WithSourceThreads(execution.ThreadId),
            new Contract.DynamicToolCallParams
            {
                ThreadId = execution.ThreadId,
                TurnId = execution.TurnId ?? string.Empty,
                CallId = execution.CallId,
                Namespace = spec.Namespace,
                Tool = spec.Name,
                Arguments = JsonSerializer.SerializeToElement(arguments, JsonOptions)
            },
            settled.Token);
        _pending.TryAdd(call, 0);
        try
        {
            foreach (var (connection, transport) in subscribers.GetDynamicToolRecipients(call.ThreadIds))
                _ = OfferAsync(call, connection, transport);
            call.CompleteDispatch();
            return await call.Result.WaitAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            return Failed("DynamicToolCancelled", $"Dynamic tool '{spec.Name}' was cancelled before a client responded.");
        }
        finally
        {
            _pending.TryRemove(call, out _);
            await settled.CancelAsync();
        }
    }

    private static async Task OfferAsync(PendingCall call, AppServerConnection connection, IAppServerTransport transport)
    {
        if (!call.TryAddRecipient(connection))
            return;
        try
        {
            var response = await transport.RequestAsync(
                Contract.AppServerRpc.DynamicToolCall,
                call.Params,
                call.Settled,
                Timeout.InfiniteTimeSpan);
            if (response.Error is { } error)
                call.Decline(error.ToString());
            else
                call.Complete(ReadResult(call.Params.Tool, response));
        }
        catch (Exception ex) when (ex is OperationCanceledException || AppServerEventDispatcher.IsTransportUnavailableException(ex))
        {
            // A lost connection has not declined: the client answers after it resumes the thread.
        }
        catch (Exception ex)
        {
            call.Decline(ex.Message);
        }
    }

    private static RuntimeDynamicToolCallResult ReadResult(
        string tool,
        AppServerTypedClientResponse<Contract.DynamicToolCallResult> response)
    {
        if (response.Result is null)
            return Failed("DynamicToolResultInvalid", response.InvalidResult ?? $"Dynamic tool '{tool}' returned no result.");

        var result = ToRuntimeResult(response.Result);
        if (!TryValidateResult(result, out var error))
            return Failed("DynamicToolResultInvalid", error);

        AddStructuredText(result);
        return result;
    }

    private IReadOnlyList<string> WithSourceThreads(string threadId)
    {
        var threads = new List<string> { threadId };
        while (_sourceThreads.TryGetValue(threads[^1], out var source))
            threads.Add(source);
        return threads;
    }

    private sealed class PendingCall(
        IReadOnlyList<string> threadIds,
        Contract.DynamicToolCallParams parameters,
        CancellationToken settled)
    {
        private readonly Lock _gate = new();
        private readonly HashSet<AppServerConnection> _recipients = [];
        private readonly TaskCompletionSource<RuntimeDynamicToolCallResult> _result =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        // Dispatch counts as one recipient, so an early decline cannot fail a call that is still being sent.
        private int _undecided = 1;

        public IReadOnlyList<string> ThreadIds { get; } = threadIds;
        public Contract.DynamicToolCallParams Params { get; } = parameters;
        public CancellationToken Settled { get; } = settled;
        public Task<RuntimeDynamicToolCallResult> Result => _result.Task;

        public bool TryAddRecipient(AppServerConnection connection)
        {
            lock (_gate)
            {
                if (!_recipients.Add(connection))
                    return false;
                _undecided++;
                return true;
            }
        }

        public void CompleteDispatch() => Decline("no client is connected to the thread.");

        public void Complete(RuntimeDynamicToolCallResult result) => _result.TrySetResult(result);

        public void Decline(string reason)
        {
            lock (_gate)
            {
                if (--_undecided > 0)
                    return;
            }

            _result.TrySetResult(Failed(
                "DynamicToolUnavailable", $"No connected client handles dynamic tool '{Params.Tool}': {reason}"));
        }
    }
}
