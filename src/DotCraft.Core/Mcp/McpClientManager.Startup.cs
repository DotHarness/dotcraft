using ModelContextProtocol.Client;

namespace DotCraft.Mcp;

public enum McpUnavailableReason
{
    Connecting,
    Failed,
    AuthenticationRequired
}

public sealed record UnavailableMcpServer(string Name, McpUnavailableReason Reason);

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

    internal async Task<IReadOnlyList<UnavailableMcpServer>> ListUnavailableServersAsync(CancellationToken cancellationToken)
    {
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            return _servers.Values
                .Where(static state => state.Status.Enabled && state.CachedCatalog is not { IsValid: true })
                .Select(static state => (state.Config.Name, Reason: UnavailableReason(state)))
                .Where(static server => server.Reason is not null)
                .Select(static server => new UnavailableMcpServer(server.Name, server.Reason!.Value))
                .OrderBy(static server => server.Name, StringComparer.Ordinal)
                .ToArray();
        }
        finally
        {
            _mutex.Release();
        }
    }

    // A server retrying after a failure stays failed, so its status does not alternate between Turns.
    private static McpUnavailableReason? UnavailableReason(ServerRuntimeState state) => state.Status.StartupState switch
    {
        "starting" => state.HttpStartupRetries > 0 ? McpUnavailableReason.Failed : McpUnavailableReason.Connecting,
        "error" => state.Status.AuthStatus == McpAuthenticationStatuses.NotLoggedIn
            ? McpUnavailableReason.AuthenticationRequired
            : McpUnavailableReason.Failed,
        _ => null
    };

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
