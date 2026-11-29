using System.Text.Json;
using DotCraft.Memory;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public sealed partial class AppServerHost
{
    private void BroadcastThreadRenamed(SessionThread thread)
    {
        if (string.IsNullOrEmpty(thread.DisplayName)) return;
        _hiddenThreads.Observe(thread);
        BroadcastThreadListChange(thread.Id, Contract.AppServerRpc.ThreadRenamed.Name,
            new Contract.ThreadRenamedNotification { ThreadId = thread.Id, DisplayName = thread.DisplayName });
    }

    private void BroadcastThreadStatusChanged(string threadId, ThreadStatus previousStatus, ThreadStatus newStatus)
    {
        var lifecycle = ThreadLifecycleNotification.For(threadId, newStatus);
        BroadcastThreadListChange(threadId, lifecycle.Method, lifecycle.Params,
            AppServerRequestContext.CurrentTransport, AppServerRequestContext.CurrentResponseWritten);
    }

    private void BroadcastThreadDeleted(string threadId)
    {
        _threadRuntimeNotifications.RemoveThread(threadId);
        BroadcastThreadListChange(threadId, Contract.AppServerRpc.ThreadDeleted.Name,
            new Contract.ThreadDeletedNotification { ThreadId = threadId });
        _hiddenThreads.Forget(threadId);
    }

    private void BroadcastThreadListChange(
        string threadId,
        string method,
        object parameters,
        IAppServerTransport? initiatingTransport = null,
        Task? responseWritten = null) =>
        _threadRuntimeNotifications.BroadcastListChange(method, parameters, _activeTransports,
            (_, connection) => _hiddenThreads.Accepts(threadId, connection), initiatingTransport, responseWritten);

    private SessionRuntimeSnapshot WithBackgroundWork(SessionRuntimeSnapshot snapshot, string threadId)
    {
        snapshot.HasBackgroundWork = runtime.SessionService.HasBackgroundWork(threadId);
        return snapshot;
    }

    private void BroadcastThreadUpdated(SessionThread thread)
    {
        _hiddenThreads.Observe(thread);
        BroadcastThreadSettingsUpdated(thread);
        SessionWireThread wire;
        lock (thread.Metadata)
            wire = thread.ToWire(includeTurns: false) with
            {
                Configuration = thread.Configuration is { } configuration
                    ? JsonSerializer.SerializeToElement(configuration, SessionWireJsonOptions.Default)
                        .Deserialize<ThreadConfiguration>(SessionWireJsonOptions.Default)
                    : null
            };
        wire = wire with { Runtime = runtime.SessionService.GetThreadRuntimeSnapshot(thread).ToWireRuntimeState() };
        var skipTransport = string.Equals(AppServerRequestContext.CurrentMethod,
            Contract.AppServerRpc.ThreadWorktreeHandoff.Name, StringComparison.Ordinal)
            ? AppServerRequestContext.CurrentTransport : null;
        foreach (var (transport, connection) in _activeTransports)
        {
            if (!connection.ShouldSendNotification(Contract.AppServerRpc.ThreadUpdated.Name)
                || !_hiddenThreads.Accepts(thread.Id, connection)
                || ReferenceEquals(transport, skipTransport)) continue;
            _ = SendThreadPresentationAsync(transport, connection, thread.Id, snapshot =>
            {
                var current = snapshot is null ? wire : wire with
                {
                    Configuration = snapshot.Configuration,
                    Runtime = WithBackgroundWork(snapshot.Runtime.ToWireRuntimeState(), thread.Id),
                    ContextUsage = snapshot.ContextUsage ?? wire.ContextUsage,
                    QueuedInputs = snapshot.QueuedInputs.ToList()
                };
                return transport.NotifyAsync(Contract.AppServerRpc.ThreadUpdated,
                    new Contract.ThreadNotification { Thread = AppServerContractMapper.ToContract(current) }, CancellationToken.None);
            });
        }
    }

    private void BroadcastThreadSettingsUpdated(SessionThread thread)
    {
        var mode = thread.Configuration?.Mode ?? "agent";
        foreach (var (transport, connection) in _activeTransports)
        {
            if (!connection.ShouldSendNotification(Contract.AppServerRpc.ThreadSettingsUpdated.Name)
                || !_hiddenThreads.Accepts(thread.Id, connection)) continue;
            _ = SendThreadPresentationAsync(transport, connection, thread.Id, snapshot =>
                transport.NotifyAsync(Contract.AppServerRpc.ThreadSettingsUpdated,
                    new Contract.ThreadSettingsUpdatedNotification
                    {
                        ThreadId = thread.Id,
                        Mode = snapshot?.Configuration?.Mode ?? mode
                    }, CancellationToken.None));
        }
    }

    private void BroadcastPlanUpdated(string threadId, StructuredPlan plan)
    {
        var parameters = BuildPlanUpdatedParameters(threadId, plan);
        foreach (var (transport, connection) in _activeTransports)
        {
            if (!connection.ShouldSendNotification(Contract.AppServerRpc.PlanUpdated.Name)) continue;
            _ = SendThreadPresentationAsync(transport, connection, threadId, snapshot =>
                transport.NotifyAsync(Contract.AppServerRpc.PlanUpdated,
                    snapshot?.Plan is { } current ? BuildPlanUpdatedParameters(threadId, current) : parameters,
                    CancellationToken.None));
        }
    }

    private async Task SendThreadPresentationAsync(
        IAppServerTransport transport,
        AppServerConnection connection,
        string threadId,
        Func<ThreadObservationSnapshot?, Task> send)
    {
        try
        {
            await connection.RunThreadNotificationAsync(threadId, snapshot =>
            {
                snapshot?.EnsureCurrent();
                return send(snapshot);
            });
        }
        catch (OperationCanceledException) { }
        catch { _activeTransports.TryRemove(transport, out _); }
    }

    internal static object BuildPlanUpdatedNotification(string threadId, StructuredPlan plan) => new
    {
        jsonrpc = "2.0", method = Contract.AppServerRpc.PlanUpdated.Name,
        @params = BuildPlanUpdatedParameters(threadId, plan)
    };

    private static Contract.PlanUpdatedNotification BuildPlanUpdatedParameters(string threadId, StructuredPlan plan) => new()
    {
        ThreadId = threadId, Title = plan.Title, Overview = plan.Overview, Content = plan.Content,
        Todos = plan.Todos.Select(todo => new Contract.PlanTodo
        {
            Id = todo.Id, Content = todo.Content, Priority = todo.Priority, Status = todo.Status,
            ActiveForm = todo.ActiveForm is null ? default : todo.ActiveForm
        }).ToArray()
    };
}
