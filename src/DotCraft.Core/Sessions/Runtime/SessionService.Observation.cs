using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    public async Task<ThreadObservation> ObserveThreadAsync(
        string threadId,
        ThreadObservationView view = ThreadObservationView.Metadata,
        IReadOnlyList<ToolName>? summaryTools = null,
        CancellationToken ct = default)
    {
        var id = NormalizeRequiredThreadId(threadId);
        if (!_runtimeRegistry.TryGetRuntime(id, out var runtime))
            throw new InvalidOperationException($"Thread '{id}' has no loaded runtime.");

        await PrepareObservationStateAsync(runtime, ct);
        return await runtime.Commands.InvokeAsync(commandCt =>
        {
            commandCt.ThrowIfCancellationRequested();
            if (!_runtimeRegistry.IsCurrent(id, runtime) || _runtimeRegistry.IsPendingPermanentDeletion(id))
                throw new InvalidOperationException($"Thread '{id}' runtime is no longer current.");
            var controls = new SessionThread
            {
                Id = id,
                Configuration = runtime.Thread.Configuration
            };
            var observation = runtime.Broker.Observe(
                controls, runtime.Maintenance?.Kind, view, summaryTools ?? [], ct, runtime.Generation);
            var subscription = observation.Subscription;
            subscription.Refresh = async (nextView, tools, respond, refreshCt, selection) =>
            {
                refreshCt.ThrowIfCancellationRequested();
                EnsureCurrent();
                await PrepareObservationStateAsync(runtime, refreshCt);

                Task response;
                try
                {
                    response = await runtime.Commands.InvokeAsync(refreshCommandCt =>
                    {
                        refreshCommandCt.ThrowIfCancellationRequested();
                        EnsureCurrent();
                        return Task.FromResult(subscription.QueueRefresh(
                            new SessionThread
                            {
                                Id = id,
                                Configuration = runtime.Thread.Configuration
                            },
                            runtime.Maintenance?.Kind, nextView, tools, respond, refreshCt, selection));
                    }, refreshCt);
                }
                catch (ObjectDisposedException) when (RuntimeInvalidated())
                {
                    throw new OperationCanceledException($"Thread '{id}' runtime is no longer current.");
                }
                await response;

                bool RuntimeInvalidated() =>
                    !_runtimeRegistry.IsCurrent(id, runtime) || _runtimeRegistry.IsPendingPermanentDeletion(id);

                void EnsureCurrent()
                {
                    if (RuntimeInvalidated())
                        throw new OperationCanceledException($"Thread '{id}' runtime is no longer current.");
                }
            };
            return Task.FromResult(observation);
        }, ct);
    }
}
