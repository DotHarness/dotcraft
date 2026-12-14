namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    private long _catalogRevision;
    internal long CatalogRevision => Volatile.Read(ref _catalogRevision);

    private void RefreshCachedCatalogUnsafe(ServerRuntimeState state)
    {
        if (state.CachedCatalog is not { IsValid: false } previous)
            return;

        var current = CatalogCache?.Find(state.ConnectionIdentity, state.Config, CatalogOwner);
        state.CachedCatalog = current;
        if (current is null || !SameRegistrations(previous.Tools, current.Tools, state.Config))
            Interlocked.Increment(ref _catalogRevision);
        if (current is null && state.Status.StartupState == "idle")
            TryStartConnectInBackgroundUnsafe(state, state.DeferredLaunch);
    }

    internal async Task WaitForOptionalCatalogAsync(CancellationToken cancellationToken)
    {
        List<Task> startups = [];
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            foreach (var state in _servers.Values)
            {
                RefreshCachedCatalogUnsafe(state);
                if (!IsStarting(state.Status) || state.GraceUsed || state.CachedCatalog is not null)
                    continue;
                state.GraceUsed = true;
                startups.Add(state.Startup);
            }
        }
        finally
        {
            _mutex.Release();
        }

        try
        {
            await Task.WhenAll(startups).WaitAsync(TimeSpan.FromSeconds(1), cancellationToken);
        }
        catch (TimeoutException)
        {
            // Discovery continues under the server's own timeout for subsequent Turns.
        }
    }

    /// <summary>Startup failures are reported through server status, not thrown to the caller.</summary>
    public async Task EnsureServerReadyAsync(string serverName, CancellationToken cancellationToken = default)
    {
        if (WaitForRuntimeRefresh is { } prepare)
            await prepare(cancellationToken).ConfigureAwait(false);
        Task startup;
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            if (!_servers.TryGetValue(serverName, out var state))
                return;
            if (state.Status.StartupState == "idle" && state.CachedCatalog is not null)
                TryStartConnectInBackgroundUnsafe(state, state.DeferredLaunch);
            if (!IsStarting(state.Status))
                return;
            startup = state.Startup;
        }
        finally
        {
            _mutex.Release();
        }
        await startup.WaitAsync(cancellationToken);
    }
}
