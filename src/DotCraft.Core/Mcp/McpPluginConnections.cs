namespace DotCraft.Mcp;

internal sealed class McpPluginConnections
{
    private static readonly StringComparer PathComparer =
        OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
    private readonly object _gate = new();
    private readonly Dictionary<string, Installation> _installations = new(PathComparer);

    internal static string NormalizeRoot(string root) =>
        Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));

    internal static bool BelongsTo(McpServerConfig config, string root) =>
        PathComparer.Equals(config.Origin.PluginRoot, root);

    public bool IsSuspended(McpServerConfig config)
    {
        if (config.Origin.PluginRoot is not { } root)
            return false;

        lock (_gate)
            return _installations.TryGetValue(root, out var installation) && installation.Suspended;
    }

    public bool TryReserve(McpClientManager owner, McpServerConfig config, out Reservation? reservation)
    {
        reservation = null;
        if (config.Origin.PluginRoot is not { } root)
            return true;

        lock (_gate)
        {
            if ((_installations.TryGetValue(root, out var registered) && registered.Suspended) || !Directory.Exists(root))
                return false;

            var installation = registered ?? GetOrCreate(root);
            reservation = new Reservation(this, root, owner);
            installation.Connections.Add(reservation);
            return true;
        }
    }

    public async Task<IAsyncDisposable> SuspendAsync(string pluginRoot, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var root = NormalizeRoot(pluginRoot);
        Reservation[] connections;

        lock (_gate)
        {
            var installation = GetOrCreate(root);
            if (installation.Suspended)
                throw new InvalidOperationException("The plugin's MCP connections are already suspended.");
            installation.Suspended = true;
            connections = [.. installation.Connections];
        }

        var suspension = new Suspension(this, root);
        try
        {
            await Task.WhenAll(connections.Select(static connection => connection.Owner).Distinct()
                .Select(owner => owner.DropPluginConnectionsAsync(root, cancellationToken)))
                .ConfigureAwait(false);
            var errors = await Task.WhenAll(connections.Select(static connection => connection.Closed.Task))
                .WaitAsync(cancellationToken).ConfigureAwait(false);
            if (errors.FirstOrDefault(static error => error is not null) is { } error)
                throw new IOException("An MCP connection could not be closed for plugin removal.", error);

            return suspension;
        }
        catch
        {
            await suspension.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    private Installation GetOrCreate(string root)
    {
        if (!_installations.TryGetValue(root, out var installation))
            _installations.Add(root, installation = new Installation());
        return installation;
    }

    private void Complete(string root, Reservation connection, Exception? error)
    {
        lock (_gate)
        {
            var installation = _installations[root];
            connection.Closed.SetResult(error);
            installation.Connections.Remove(connection);
            if (!installation.Suspended && installation.Connections.Count == 0)
                _installations.Remove(root);
        }
    }

    private void Resume(string root)
    {
        lock (_gate)
        {
            var installation = _installations[root];
            installation.Suspended = false;
            if (installation.Connections.Count == 0)
                _installations.Remove(root);
        }
    }

    private sealed class Installation
    {
        public bool Suspended;
        public readonly HashSet<Reservation> Connections = [];
    }

    internal sealed class Reservation(McpPluginConnections tracker, string root, McpClientManager owner) : IDisposable
    {
        private int _completed;
        public McpClientManager Owner { get; } = owner;
        public TaskCompletionSource<Exception?> Closed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public IAsyncDisposable Attach(IAsyncDisposable client) => new TrackedClient(client, this);

        public void Dispose() => Complete(null);

        private void Complete(Exception? error)
        {
            if (Interlocked.Exchange(ref _completed, 1) == 0)
                tracker.Complete(root, this, error);
        }

        private sealed class TrackedClient(IAsyncDisposable client, Reservation reservation) : IAsyncDisposable
        {
            public async ValueTask DisposeAsync()
            {
                Exception? error = null;
                try
                {
                    await client.DisposeAsync().ConfigureAwait(false);
                }
                catch (Exception exception)
                {
                    error = exception;
                    throw;
                }
                finally
                {
                    reservation.Complete(error);
                }
            }
        }
    }

    private sealed class Suspension(McpPluginConnections tracker, string root) : IAsyncDisposable
    {
        private int _disposed;

        public ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) == 0)
                tracker.Resume(root);
            return ValueTask.CompletedTask;
        }
    }
}
