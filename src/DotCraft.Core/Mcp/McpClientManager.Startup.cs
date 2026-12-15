using ModelContextProtocol.Client;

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

    internal TimeProvider StartupClock { get; init; } = TimeProvider.System;

    private static bool IsTransientHttpStartupFailure(Exception? failure)
    {
        for (var current = failure; current is not null; current = current.InnerException)
        {
            var status = current switch
            {
                HttpRequestException request => request.StatusCode,
                ClientTransportClosedException { Details: HttpClientCompletionDetails details } => details.HttpStatusCode,
                _ => null
            };
            if (status is not null)
                return (int)status is 408 or 429 or 500 or 502 or 503 or 504;
        }
        return false;
    }

    private ServerRuntimeState RetryHttpStartupIfDueUnsafe(ServerRuntimeState state)
    {
        if (state.HttpStartupFailedAt is not { } failedAt)
            return state;

        if (state.HttpStartupRetries > 0)
        {
            var seconds = Math.Min(30, Math.Pow(2, state.HttpStartupRetries - 1));
            if (StartupClock.GetElapsedTime(failedAt) < TimeSpan.FromSeconds(seconds))
                return state;
        }

        var retry = CreateServerState(state.Config, state.ConnectionIdentity);
        retry.HttpStartupRetries = state.HttpStartupRetries + 1;
        if (!TryStartConnectInBackgroundUnsafe(retry, launch: null))
            return state;

        _servers[state.Config.Name] = retry;
        return retry;
    }

    internal async Task WaitForOptionalCatalogAsync(CancellationToken cancellationToken)
    {
        List<Task> startups = [];
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            foreach (var previous in _servers.Values.ToArray())
            {
                var state = RetryHttpStartupIfDueUnsafe(previous);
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
