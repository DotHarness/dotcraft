using DotCraft.Mcp;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    public async Task<IReadOnlyList<McpServerStatusSnapshot>> ListLoadedMcpStatusesAsync(CancellationToken cancellationToken)
    {
        var declarations = (agentFactory.RuntimeContext.McpClientManager?.ServerConfigs ?? [])
            .ToDictionary(server => server.Name, StringComparer.OrdinalIgnoreCase);
        var statuses = new List<McpServerStatusSnapshot>();
        foreach (var runtime in _runtimeRegistry.Values)
        {
            if (runtime.Thread.Status != ThreadStatus.Active || runtime.McpManager is not { } manager)
                continue;

            var loaded = await manager.ListStatusesAsync(cancellationToken).ConfigureAwait(false);
            statuses.AddRange(loaded.Where(status => status.Origin.IsThread ||
                (declarations.TryGetValue(status.Name, out var current) &&
                 current.Enabled == status.Enabled && current.Origin.Kind == status.Origin.Kind)));
        }
        return statuses;
    }

    public Task RefreshMcpRuntimesAsync(CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        foreach (var runtime in _runtimeRegistry.Values)
        {
            if (runtime.Thread.Composition?.InheritTools == false || runtime.Thread.Status != ThreadStatus.Active || runtime.Commands.IsClosed)
                continue;
            runtime.MarkToolSnapshotDirty();
            runtime.McpRefresh.Request(
                ct => RefreshThreadMcpRuntimeAsync(runtime, ct),
                exception => Logger?.LogWarning(exception, "Refreshing MCP runtime for thread {ThreadId} failed.", runtime.Thread.Id));
        }
        return Task.CompletedTask;
    }

    private async Task RefreshThreadMcpRuntimeAsync(ThreadRuntime runtime, CancellationToken ct)
    {
        McpClientManager? manager;
        using (await AcquireThreadAgentLockAsync(runtime.Thread.Id, ct).ConfigureAwait(false))
        {
            if (!_runtimeRegistry.IsCurrent(runtime.Thread.Id, runtime)
                || runtime.Thread.Status != ThreadStatus.Active
                || IsPendingPermanentDeletion(runtime.Thread.Id))
                return;
            manager = await ReconcileMcpRuntimeAsync(
                runtime.Thread, runtime, runtime.Thread.Configuration ?? new ThreadConfiguration(), ct).ConfigureAwait(false);
        }

        if (manager is not null)
            await manager.WaitForStartupCompletionAsync(ct).ConfigureAwait(false);

        using (await AcquireThreadAgentLockAsync(runtime.Thread.Id, ct).ConfigureAwait(false))
        {
            if (_runtimeRegistry.IsCurrent(runtime.Thread.Id, runtime) && runtime.Thread.Status == ThreadStatus.Active)
                ClearThreadAgentCaches(runtime.Thread.Id);
        }
    }
}
