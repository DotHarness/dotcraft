namespace DotCraft.Agents;

/// <summary>Keeps one idle Responses WebSocket per conversation route and the per-session HTTP fallback.</summary>
internal sealed class ChatGptResponsesWebSocketPool(TimeProvider? time = null) : IAsyncDisposable
{
    internal static readonly TimeSpan FallbackCooldown = TimeSpan.FromMinutes(5);
    // Bounds open sockets held for threads that are no longer active.
    internal static readonly TimeSpan IdleLimit = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan SweepInterval = TimeSpan.FromMinutes(1);

    private readonly object _gate = new();
    private readonly Dictionary<string, ChatGptResponsesWebSocketConnection> _idle = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTimeOffset?> _fallback = new(StringComparer.Ordinal);
    private readonly Dictionary<string, int> _streamFailures = new(StringComparer.Ordinal);
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private ITimer? _sweeper;
    private bool _disposed;

    public DateTimeOffset Now => _time.GetUtcNow();

    internal int IdleCount
    {
        get
        {
            lock (_gate)
                return _idle.Count;
        }
    }

    public ChatGptResponsesWebSocketConnection? TryCheckout(string routeKey)
    {
        ChatGptResponsesWebSocketConnection? connection;
        lock (_gate)
        {
            if (!_idle.Remove(routeKey, out connection))
                return null;
        }

        if (IsReusable(connection, Now) && connection.DiscardStaleMessages())
            return connection;

        Discard(connection);
        return null;
    }

    public void Return(string routeKey, ChatGptResponsesWebSocketConnection connection)
    {
        connection.LastUsedAt = Now;
        if (!IsReusable(connection, Now))
        {
            Discard(connection);
            return;
        }

        ChatGptResponsesWebSocketConnection? replaced;
        lock (_gate)
        {
            if (_disposed)
            {
                replaced = connection;
            }
            else
            {
                _idle.Remove(routeKey, out replaced);
                _idle[routeKey] = connection;
                _sweeper ??= _time.CreateTimer(static state => ((ChatGptResponsesWebSocketPool)state!).Sweep(),
                    this, SweepInterval, SweepInterval);
            }
        }

        if (replaced is not null)
            Discard(replaced);
    }

    public static void Discard(ChatGptResponsesWebSocketConnection connection) =>
        _ = connection.DisposeAsync().AsTask();

    public string? ActiveFallbackReason(string sessionKey)
    {
        lock (_gate)
        {
            if (!_fallback.TryGetValue(sessionKey, out var until))
                return null;
            if (until is null)
                return "session_fallback";
            if (until > Now)
                return "cooldown";
            _fallback.Remove(sessionKey);
            return null;
        }
    }

    /// <summary>Routes the session over HTTP until <paramref name="until"/>, or permanently when it is null.</summary>
    public bool ActivateFallback(string sessionKey, DateTimeOffset? until)
    {
        List<ChatGptResponsesWebSocketConnection> discarded = [];
        bool activated;
        lock (_gate)
        {
            activated = !_fallback.TryGetValue(sessionKey, out var current)
                        || current is { } currentUntil && currentUntil <= Now;
            if (activated || current is not null && until is null)
                _fallback[sessionKey] = until;
            _streamFailures.Remove(sessionKey);
            foreach (var (key, connection) in _idle.ToArray())
            {
                if (RouteBelongsToSession(key, sessionKey))
                {
                    _idle.Remove(key);
                    discarded.Add(connection);
                }
            }
        }

        foreach (var connection in discarded)
            Discard(connection);
        return activated;
    }

    /// <summary>Counts consecutive streams of the session that broke after output started.</summary>
    public int RecordStreamEnd(string sessionKey, bool completed)
    {
        lock (_gate)
        {
            if (completed)
            {
                _streamFailures.Remove(sessionKey);
                return 0;
            }

            _streamFailures.TryGetValue(sessionKey, out var failures);
            return _streamFailures[sessionKey] = failures + 1;
        }
    }

    internal static string RouteKey(string sessionKey, string connectionIdentity) =>
        sessionKey + "\n" + connectionIdentity;

    private static bool RouteBelongsToSession(string routeKey, string sessionKey) =>
        routeKey.StartsWith(sessionKey + "\n", StringComparison.Ordinal);

    private static bool IsReusable(ChatGptResponsesWebSocketConnection connection, DateTimeOffset now) =>
        connection.IsAlive && now - connection.LastUsedAt < IdleLimit;

    private void Sweep()
    {
        List<ChatGptResponsesWebSocketConnection> expired = [];
        var now = Now;
        lock (_gate)
        {
            foreach (var (key, connection) in _idle.ToArray())
            {
                if (!IsReusable(connection, now))
                {
                    _idle.Remove(key);
                    expired.Add(connection);
                }
            }
        }

        foreach (var connection in expired)
            Discard(connection);
    }

    public async ValueTask DisposeAsync()
    {
        ChatGptResponsesWebSocketConnection[] connections;
        lock (_gate)
        {
            if (_disposed)
                return;
            _disposed = true;
            connections = [.. _idle.Values];
            _idle.Clear();
            _sweeper?.Dispose();
            _sweeper = null;
        }

        foreach (var connection in connections)
            await connection.DisposeAsync().ConfigureAwait(false);
    }
}
