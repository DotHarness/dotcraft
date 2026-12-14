namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    public async Task ConfigureWorkspaceAsync(
        IEnumerable<McpServerConfig> servers, CancellationToken cancellationToken = default)
    {
        List<IAsyncDisposable> retired = [];
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            ThrowIfDisposed();
            foreach (var state in _servers.Values)
            {
                CancelStartupUnsafe(state);
                CollectClientUnsafe(state, retired);
            }
            _servers.Clear();
            foreach (var server in servers)
            {
                var config = server.Clone();
                _servers[config.Name] = new ServerRuntimeState
                {
                    Config = config,
                    Status = CreateStatus(config, config.Enabled ? "idle" : "disabled")
                };
            }
            RebuildToolIndexUnsafe();
        }
        finally
        {
            _mutex.Release();
        }
        await DisposeClientsAsync(retired);
    }

    public async Task<McpClientManager> OpenTemporaryAsync(
        IReadOnlyList<McpServerConfig> servers, CancellationToken cancellationToken)
    {
        var temporary = new McpClientManager(_connectServer, _logger, _userDataPath)
        {
            PluginConnections = PluginConnections
        };
        try
        {
            await temporary.ConnectAsync(servers, cancellationToken);
            await temporary.WaitForStartupCompletionAsync(cancellationToken);
            return temporary;
        }
        catch
        {
            await temporary.DisposeAsync();
            throw;
        }
    }
}
