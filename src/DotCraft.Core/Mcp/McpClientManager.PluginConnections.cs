namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    internal McpPluginConnections PluginConnections { get; init; } = new();

    internal async Task DropPluginConnectionsAsync(string root, CancellationToken cancellationToken)
    {
        List<IAsyncDisposable> clients = [];
        Task cleanup;
        await _mutex.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_disposed)
                return;

            var names = _servers.Where(pair => McpPluginConnections.BelongsTo(pair.Value.Config, root))
                .Select(static pair => pair.Key).ToArray();
            if (names.Length == 0)
                return;

            foreach (var name in names)
            {
                var state = _servers[name];
                _servers.Remove(name);
                CancelStartupUnsafe(state);
                CollectClientUnsafe(state, clients);
            }
            Interlocked.Increment(ref _catalogRevision);
            RebuildToolIndexUnsafe();
            cleanup = DisposeRetiredClientsUnsafe(clients);
        }
        finally
        {
            _mutex.Release();
        }

        await cleanup.WaitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<McpConnectionResult> ConnectWithPluginOwnershipAsync(
        McpServerConfig config, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!PluginConnections.TryReserve(this, config, out var reservation))
            throw new InvalidOperationException("The MCP server's plugin installation is unavailable.");

        try
        {
            var result = await _connectServer(config, cancellationToken).ConfigureAwait(false);
            return reservation is null ? result : result with { Client = AttachPluginOwnership(result.Client, ref reservation) };
        }
        finally
        {
            reservation?.Dispose();
        }
    }

    private static IAsyncDisposable AttachPluginOwnership(
        IAsyncDisposable client, ref McpPluginConnections.Reservation? reservation)
    {
        if (reservation is null)
            return client;

        var owned = reservation.Attach(client);
        reservation = null;
        return owned;
    }
}
