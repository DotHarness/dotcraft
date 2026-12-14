using System.Diagnostics;
using Microsoft.Extensions.AI;
using ModelContextProtocol.Client;

namespace DotCraft.Mcp;

internal sealed class McpStdioConnectionPool
{
    private readonly object _gate = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);

    public async Task<McpConnectionResult> ConnectAsync(
        string key,
        McpServerConfig server,
        McpStdioLaunch launch,
        IMcpElicitationHandler? elicitationHandler,
        Stopwatch startup,
        Func<CancellationTokenSource> createStartupTimeout)
    {
        using var startupTimeout = createStartupTimeout();
        var cancellationToken = startupTimeout.Token;
        cancellationToken.ThrowIfCancellationRequested();
        using var startupScope = new McpInvocationScope(null, null);
        Entry entry;
        bool creator;
        lock (_gate)
        {
            if (_entries.TryGetValue(key, out var existing) && !existing.IsClosed)
            {
                entry = existing;
                creator = false;
            }
            else
            {
                startup.Start();
                var created = new Entry(key);
                created.Startup = Task.Run(() => StartAsync(created, server, launch, elicitationHandler));
                _entries[key] = entry = created;
                creator = true;
            }
            entry.Owners++;
        }

        var lease = new Lease(this, entry);
        try
        {
            if (!creator)
                await Task.WhenAny(entry.Startup, entry.Declined.Task).WaitAsync(cancellationToken);

            if (creator || !entry.Declined.Task.IsCompleted)
            {
                var started = await entry.Startup.WaitAsync(cancellationToken);
                var tools = creator
                    ? started.Tools
                    : await ListSharedToolsAsync(entry, started.ProtocolClient!, cancellationToken);
                return started with { Client = lease, Tools = tools };
            }
        }
        catch
        {
            await lease.DisposeAsync();
            throw;
        }

        await lease.DisposeAsync();
        using var privateStartupTimeout = createStartupTimeout();
        startup.Start();
        return await CreateAsync(server, launch, elicitationHandler, privateStartupTimeout.Token);
    }

    private async Task<McpConnectionResult> StartAsync(
        Entry entry, McpServerConfig server, McpStdioLaunch launch, IMcpElicitationHandler? elicitationHandler)
    {
        try
        {
            var connection = await CreateAsync(server, launch, elicitationHandler, entry.Lifetime.Token,
                declineSharing: () => Decline(entry));
            lock (_gate)
                entry.Starting = false;
            return connection;
        }
        catch
        {
            Decline(entry);
            throw;
        }
    }

    private static async Task<McpConnectionResult> CreateAsync(
        McpServerConfig server, McpStdioLaunch launch, IMcpElicitationHandler? elicitationHandler,
        CancellationToken cancellationToken, Action? declineSharing = null)
    {
        var client = await McpProtocolClientFactory.CreateAsync(server, elicitationHandler,
            oauthOptions: null, userDataPath: null, cancellationToken, launch, declineSharing);
        try
        {
            return new McpConnectionResult(client, await ListToolsAsync(client, cancellationToken),
                HasSessionId: !string.IsNullOrWhiteSpace(client.SessionId), ProtocolClient: client,
                AuthStatus: McpProtocolClientFactory.HasConfiguredBearerToken(server)
                    ? McpAuthenticationStatuses.BearerToken
                    : McpAuthenticationStatuses.Unsupported);
        }
        catch
        {
            await client.DisposeAsync();
            throw;
        }
    }

    private async Task<IReadOnlyList<AIFunction>> ListSharedToolsAsync(
        Entry entry, McpClient client, CancellationToken cancellationToken)
    {
        try
        {
            return await ListToolsAsync(client, cancellationToken);
        }
        catch (IOException ex)
        {
            lock (_gate)
                Detach(entry);
            throw new McpSharedDiscoveryDisconnectedException(ex);
        }
    }

    private static async Task<IReadOnlyList<AIFunction>> ListToolsAsync(McpClient client, CancellationToken cancellationToken) =>
        [.. await client.ListToolsAsync(cancellationToken: cancellationToken)];

    private void Decline(Entry entry)
    {
        lock (_gate)
        {
            if (!entry.Starting)
                return;
            Detach(entry);
            entry.Declined.TrySetResult();
        }
    }

    private void Detach(Entry entry)
    {
        if (_entries.TryGetValue(entry.Key, out var current) && ReferenceEquals(entry, current))
            _entries.Remove(entry.Key);
    }

    private async ValueTask ReleaseAsync(Entry entry)
    {
        lock (_gate)
        {
            if (--entry.Owners != 0)
                return;
            Detach(entry);
        }

        using var lifetime = entry.Lifetime;
        if (!entry.Startup.IsCompleted)
            await lifetime.CancelAsync();
        McpConnectionResult connection;
        try
        {
            connection = await entry.Startup;
        }
        catch
        {
            return;
        }
        await connection.Client.DisposeAsync();
    }

    private sealed class Entry(string key)
    {
        public string Key { get; } = key;
        public CancellationTokenSource Lifetime { get; } = new();
        public TaskCompletionSource Declined { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task<McpConnectionResult> Startup { get; set; } = null!;
        public bool Starting { get; set; } = true;
        public int Owners { get; set; }
        public bool IsClosed => Startup.IsCompletedSuccessfully && Startup.Result.ProtocolClient!.Completion.IsCompleted;
    }

    private sealed class Lease(McpStdioConnectionPool pool, Entry entry) : IAsyncDisposable
    {
        private Entry? _entry = entry;

        public ValueTask DisposeAsync() =>
            Interlocked.Exchange(ref _entry, null) is { } owned ? pool.ReleaseAsync(owned) : ValueTask.CompletedTask;
    }
}

internal sealed class McpSharedDiscoveryDisconnectedException(IOException cause) : IOException(cause.Message, cause);
