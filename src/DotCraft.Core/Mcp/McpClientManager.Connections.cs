using System.Diagnostics;
using Microsoft.Extensions.Logging;

namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    public async Task ConnectAsync(IEnumerable<McpServerConfig> servers, CancellationToken cancellationToken = default)
    {
        var configs = servers.Select(static server => server.Clone())
            .Where(static server => !string.IsNullOrWhiteSpace(server.Name))
            .GroupBy(static server => server.Name, StringComparer.OrdinalIgnoreCase)
            .Select(static group => group.First())
            .ToArray();
        var connections = new Dictionary<string, (McpConnectionIdentity Identity, McpStdioLaunch? Launch)>(
            StringComparer.OrdinalIgnoreCase);
        foreach (var config in configs)
            connections.Add(config.Name, await PrepareConnectionAsync(config, cancellationToken).ConfigureAwait(false));
        var clientsToDispose = new List<IAsyncDisposable>();
        var statuses = new List<McpServerStatusSnapshot>();
        Task cleanup;

        await _mutex.WaitAsync(cancellationToken);
        try
        {
            ThrowIfDisposed();
            foreach (var config in configs)
            {
                if (PluginConnections.IsSuspended(config))
                    connections.Remove(config.Name);
            }
            foreach (var name in _servers.Keys.Where(name => !connections.ContainsKey(name)).ToArray())
            {
                var removed = _servers[name];
                _servers.Remove(name);
                Interlocked.Increment(ref _catalogRevision);
                CancelStartupUnsafe(removed);
                CollectClientUnsafe(removed, clientsToDispose);
            }

            foreach (var config in configs)
            {
                if (!connections.TryGetValue(config.Name, out var prepared))
                    continue;
                var (identity, launch) = prepared;
                if (_servers.TryGetValue(config.Name, out var state)
                    && CanReuseConnection(state, identity, config))
                {
                    state.Config = config;
                    state.ConnectionIdentity = identity;
                    state.Status.Origin = config.Origin.Clone();
                    continue;
                }

                if (state is not null)
                {
                    CancelStartupUnsafe(state);
                    CollectClientUnsafe(state, clientsToDispose);
                }
                state = CreateServerState(config, identity);
                _servers[config.Name] = state;
                Interlocked.Increment(ref _catalogRevision);
                if (!config.Enabled)
                {
                    statuses.Add(CloneStatus(state.Status));
                    continue;
                }

                state.CachedCatalog = CatalogCache?.Find(identity, config);
                if (state.CachedCatalog is not null && (config.NormalizedTransport == "stdio" || DeferCachedHttp))
                {
                    state.Status.StartupState = "idle";
                    state.DeferredLaunch = launch;
                    continue;
                }
                if (!TryStartConnectInBackgroundUnsafe(state, launch))
                    _servers.Remove(config.Name);
            }
            RebuildToolIndexUnsafe();
            cleanup = DisposeRetiredClientsUnsafe(clientsToDispose);
        }
        finally
        {
            _mutex.Release();
        }

        foreach (var status in statuses)
            OnStatusChanged(status);
        await cleanup;
    }

    public async Task<McpServerStatusSnapshot> UpsertAsync(McpServerConfig config, CancellationToken cancellationToken = default)
    {
        var clone = config.Clone();
        var (identity, launch) = await PrepareConnectionAsync(clone, cancellationToken).ConfigureAwait(false);
        var clientsToDispose = new List<IAsyncDisposable>();
        McpServerStatusSnapshot status;
        Task cleanup;

        await _mutex.WaitAsync(cancellationToken);
        try
        {
            ThrowIfDisposed();
            var state = CreateServerState(clone, identity);
            if (clone.Enabled ? !TryStartConnectInBackgroundUnsafe(state, launch) : PluginConnections.IsSuspended(clone))
                throw new InvalidOperationException("The MCP server's plugin installation is unavailable.");

            if (_servers.TryGetValue(clone.Name, out var existing))
            {
                CancelStartupUnsafe(existing);
                CollectClientUnsafe(existing, clientsToDispose);
            }

            _servers[clone.Name] = state;
            status = CloneStatus(state.Status);
            RebuildToolIndexUnsafe();
            cleanup = DisposeRetiredClientsUnsafe(clientsToDispose);
        }
        finally
        {
            _mutex.Release();
        }

        if (!clone.Enabled)
            OnStatusChanged(status);
        await cleanup;
        return status;
    }

    public async Task<bool> RemoveAsync(string name, CancellationToken cancellationToken = default)
    {
        var clientsToDispose = new List<IAsyncDisposable>();
        Task cleanup;
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            ThrowIfDisposed();
            if (!_servers.Remove(name, out var state))
                return false;
            CancelStartupUnsafe(state);
            CollectClientUnsafe(state, clientsToDispose);
            RebuildToolIndexUnsafe();
            cleanup = DisposeRetiredClientsUnsafe(clientsToDispose);
        }
        finally
        {
            _mutex.Release();
        }
        await cleanup;
        return true;
    }

    private async ValueTask<(McpConnectionIdentity Identity, McpStdioLaunch? Launch)> PrepareConnectionAsync(
        McpServerConfig config, CancellationToken cancellationToken)
    {
        var launch = StdioConnectionPool is not null && config.Enabled && config.NormalizedTransport == "stdio"
            ? McpStdioLaunch.Capture(config) : null;
        var identity = await McpConnectionIdentity.CreateAsync(config, _userDataPath, cancellationToken, launch)
            .ConfigureAwait(false);
        return (identity, launch);
    }

    private ServerRuntimeState CreateServerState(McpServerConfig config, McpConnectionIdentity identity) => new()
    {
        Config = config,
        ConnectionIdentity = identity,
        Status = CreateStatus(config, config.Enabled ? "starting" : "disabled"),
        Generation = NextGenerationUnsafe()
    };

    // The SDK owns live-client token renewal; cache writeback must not restart a ready business session.
    private static bool CanReuseConnection(ServerRuntimeState state, McpConnectionIdentity identity, McpServerConfig config) =>
        state.ConnectionIdentity.Configuration == identity.Configuration
        && (state.Status.StartupState == "ready" || state.ConnectionIdentity.Credentials == identity.Credentials)
        && state.ProtocolClient?.Completion.IsCompleted != true
        && (state.Status.StartupState != "idle" || state.CachedCatalog is { IsValid: true } cached
            && cached.Tools.Any(tool => config.ContributesTool(tool.Name)))
        && !state.RetryOnNextPreparation
        && (state.Status.StartupState != "starting" || GetStartupTimeout(state.Config) == GetStartupTimeout(config));

    private void TrackBackgroundTaskUnsafe(Task task)
    {
        _backgroundTasks.RemoveAll(static previous => previous.IsCompleted);
        _backgroundTasks.Add(task);
    }

    private Task DisposeRetiredClientsUnsafe(List<IAsyncDisposable> clients)
    {
        if (clients.Count == 0)
            return Task.CompletedTask;
        var cleanup = Task.Run(() => DisposeClientsAsync(clients));
        TrackBackgroundTaskUnsafe(cleanup);
        return cleanup;
    }

    private void CancelStartupUnsafe(ServerRuntimeState state)
    {
        if (state.StartupCancellation is { } cancellation)
            TrackBackgroundTaskUnsafe(cancellation.CancelAsync());
    }

    private bool TryStartConnectInBackgroundUnsafe(ServerRuntimeState state, McpStdioLaunch? launch)
    {
        var config = state.Config.Clone();
        if (!PluginConnections.TryReserve(this, config, out var reservation))
            return false;

        var identity = state.ConnectionIdentity;
        var generation = state.Generation;
        var cancellation = CancellationTokenSource.CreateLinkedTokenSource(_lifetimeCts.Token);
        state.StartupCancellation = cancellation;
        state.Status.StartupState = "starting";
        state.DeferredLaunch = null;
        var task = Task.Run(async () =>
        {
            try
            {
                await ConnectServerAsync(config, identity, launch, generation, reservation, cancellation.Token);
            }
            catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
            {
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Unhandled MCP background connection error for {ServerName}", config.Name);
            }
            finally
            {
                await _mutex.WaitAsync();
                try
                {
                    if (ReferenceEquals(state.StartupCancellation, cancellation))
                        state.StartupCancellation = null;
                }
                finally
                {
                    _mutex.Release();
                }
                cancellation.Dispose();
            }
        }, CancellationToken.None);
        state.Startup = task;
        TrackBackgroundTaskUnsafe(task);
        return true;
    }

    private async Task ConnectServerAsync(
        McpServerConfig config, McpConnectionIdentity identity, McpStdioLaunch? launch,
        long generation, McpPluginConnections.Reservation? reservation, CancellationToken lifetimeToken)
    {
        IAsyncDisposable? client = null;
        try
        {
            await UpdateStatusAsync(config.Name, generation, CreateStatus(config, "starting"), lifetimeToken);
            McpConnectionResult? result = null;
            McpServerStatusSnapshot status;
            var retryOnNextPreparation = false;
            var startup = new Stopwatch();
            try
            {
                CancellationTokenSource StartTimeout() => CreateStartupTimeoutToken(config, lifetimeToken);
                if (StdioConnectionPool is { } pool && launch is not null)
                {
                    result = await pool.ConnectAsync(identity.Configuration, config, launch, ElicitationHandler, startup, StartTimeout);
                }
                else
                {
                    using var timeout = StartTimeout();
                    startup.Start();
                    result = await _connectServer(config, timeout.Token);
                }
                client = AttachPluginOwnership(result.Client, ref reservation);
                if (result.RecoveredFromStaleSession)
                    _logger?.LogInformation("MCP connection to {ServerName} recovered from stale session during startup/listTools", config.Name);
                status = CreateStatus(config, "ready");
                status.ToolCount = result.Tools.Count(tool => config.ContributesTool(tool.Name));
                status.AuthStatus = result.AuthStatus;
                status.FailureReason = result.FailureReason;
                _logger?.LogInformation("MCP connected to {ServerName} with {ToolCount} tools",
                    config.Name, status.ToolCount);
            }
            catch (OperationCanceledException) when (lifetimeToken.IsCancellationRequested)
            {
                throw;
            }
            catch (OperationCanceledException)
            {
                status = CreateStatus(config, "error");
                status.LastError = CreateStartupTimeoutMessage(config);
                _logger?.LogError("MCP connection to {ServerName} timed out", config.Name);
            }
            catch (Exception ex)
            {
                status = CreateStatus(config, "error");
                status.LastError = ex.Message;
                retryOnNextPreparation = ex is McpSharedDiscoveryDisconnectedException;
                if (FindAuthenticationRequired(ex) is { } authenticationRequired)
                {
                    status.AuthStatus = McpAuthenticationStatuses.NotLoggedIn;
                    status.FailureReason = authenticationRequired.ReauthenticationRequired
                        ? "reauthenticationRequired" : null;
                }
                _logger?.LogError(ex, "MCP connection to {ServerName} failed", config.Name);
            }

            if (startup.IsRunning)
                status.StartupDurationMs = startup.ElapsedMilliseconds;
            var accepted = await ApplyConnectResultAsync(config, generation, status,
                result?.Tools ?? [], client, result?.HasSessionId ?? false, result?.ProtocolClient,
                result?.Resources ?? [], result?.ResourceTemplates ?? [], retryOnNextPreparation, lifetimeToken);
            if (accepted)
                client = null;
        }
        finally
        {
            if (client is not null)
                await DisposeClientAsync(client);
            reservation?.Dispose();
        }
    }
}
