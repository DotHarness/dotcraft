namespace DotCraft.Agents;

/// <summary>Owns a socket while one response streams on it, and decides whether it returns to the pool.</summary>
internal sealed class ChatGptResponsesWebSocketExchange(
    ChatGptResponsesWebSocketPool pool,
    string routeKey,
    ChatGptResponsesWebSocketConnection connection,
    ChatGptResponsesWebSocketContinuation continuation,
    Action<string>? captureTurnState,
    Action<bool> onEnded)
{
    internal static readonly TimeSpan InterruptDrainTimeout = TimeSpan.FromSeconds(5);

    private int _released;

    public ChatGptResponsesWebSocketConnection Connection { get; } = connection;

    public string? ResponseId { get; private set; }

    public bool ReceivedText { get; private set; }

    public async ValueTask<ChatGptResponsesWebSocketEvent> NextAsync(CancellationToken cancellationToken)
    {
        while (true)
        {
            var message = await Connection.ReceiveAsync(cancellationToken).ConfigureAwait(false);
            var @event = ChatGptResponsesWebSocketEvents.Classify(message);
            if (@event.Text is not null)
                ReceivedText = true;
            if (@event.Kind == ChatGptResponsesWebSocketEventKind.Skip)
            {
                if (ChatGptResponsesWebSocketEvents.ReadTurnState(@event) is { } turnState)
                    captureTurnState?.Invoke(turnState);
                continue;
            }

            if (@event.Kind == ChatGptResponsesWebSocketEventKind.Forward)
                Track(@event);
            return @event;
        }
    }

    public void Finish(ChatGptResponsesWebSocketEvent terminal)
    {
        if (terminal.Type != "response.completed")
        {
            Abort(streamFailure: false);
            return;
        }

        continuation.ResponseId = ChatGptResponsesWebSocketEvents.ReadResponseId(terminal.Text!) ?? ResponseId;
        onEnded(true);
        Release(reuse: true);
    }

    public void Abort(bool streamFailure = true)
    {
        if (streamFailure)
            onEnded(false);
        Release(reuse: false);
    }

    /// <summary>Interrupts a response the caller stopped reading; the socket is reused only after the backend acknowledges and ends it.</summary>
    public void Abandon()
    {
        if (Volatile.Read(ref _released) != 0)
            return;
        if (!Connection.IsAlive)
        {
            Abort(streamFailure: false);
            return;
        }

        using (ExecutionContext.SuppressFlow())
            _ = Task.Run(InterruptAndDrainAsync);
    }

    private async Task InterruptAndDrainAsync()
    {
        using var timeout = new CancellationTokenSource(InterruptDrainTimeout);
        try
        {
            while (ResponseId is null)
            {
                var early = await NextAsync(timeout.Token).ConfigureAwait(false);
                if (IsEnd(early))
                {
                    Release(reuse: IsCleanEnd(early));
                    return;
                }
            }

            await Connection.SendTextAsync(
                    ChatGptResponsesWebSocketRequest.BuildInterrupt(ResponseId),
                    timeout.Token)
                .ConfigureAwait(false);
            var acknowledged = false;
            var ended = false;
            while (!acknowledged || !ended)
            {
                var message = await Connection.ReceiveAsync(timeout.Token).ConfigureAwait(false);
                var @event = ChatGptResponsesWebSocketEvents.Classify(message);
                if (@event.Type is ChatGptResponsesWebSocketEvents.InterruptAcceptedType
                    or ChatGptResponsesWebSocketEvents.InterruptFailedType)
                {
                    if (@event.Type == ChatGptResponsesWebSocketEvents.InterruptFailedType
                        || ChatGptResponsesWebSocketEvents.ReadResponseId(@event.Text!) != ResponseId)
                    {
                        Release(reuse: false);
                        return;
                    }

                    acknowledged = true;
                    continue;
                }

                if (!IsEnd(@event))
                    continue;
                if (!IsCleanEnd(@event))
                {
                    Release(reuse: false);
                    return;
                }

                ended = true;
            }

            Release(reuse: true);
        }
        catch
        {
            Release(reuse: false);
        }
    }

    private static bool IsEnd(ChatGptResponsesWebSocketEvent @event) =>
        @event.Kind is not (ChatGptResponsesWebSocketEventKind.Forward or ChatGptResponsesWebSocketEventKind.Skip)
        || @event.IsTerminal;

    private static bool IsCleanEnd(ChatGptResponsesWebSocketEvent @event) =>
        @event.Kind == ChatGptResponsesWebSocketEventKind.Forward
        && @event.Type is "response.completed" or "response.incomplete";

    private void Track(ChatGptResponsesWebSocketEvent @event)
    {
        switch (@event.Type)
        {
            case "response.created":
                ResponseId ??= ChatGptResponsesWebSocketEvents.ReadResponseId(@event.Text!);
                break;
            case "response.output_item.done":
                if (ChatGptResponsesWebSocketEvents.ReadOutputItem(@event.Text!) is { } item)
                    continuation.OutputItems.Add(item);
                break;
        }
    }

    private void Release(bool reuse)
    {
        if (Interlocked.Exchange(ref _released, 1) != 0)
            return;
        if (reuse)
        {
            Connection.Continuation = continuation.ResponseId is null ? null : continuation;
            pool.Return(routeKey, Connection);
        }
        else
        {
            ChatGptResponsesWebSocketPool.Discard(Connection);
        }
    }
}
