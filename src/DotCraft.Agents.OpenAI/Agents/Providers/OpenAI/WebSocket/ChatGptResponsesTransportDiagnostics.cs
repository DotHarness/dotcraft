namespace DotCraft.Agents;

internal sealed class ChatGptResponsesTransportDiagnostics
{
    private readonly ProviderRequestContext? _context = ProviderRequestContextScope.Current;
    private readonly ModelTransportInfo? _transport;

    public ChatGptResponsesTransportDiagnostics()
    {
        if (_context?.TransportInfo is null)
            Attempt = ModelStreamAttemptRuntimeScope.Current;

        _transport = _context?.TransportInfo ?? Attempt?.TransportInfo;
    }

    public ModelStreamAttemptRuntimeContext? Attempt { get; }

    public void StartHttp(string? reason, bool fallback)
    {
        if (_transport is null)
            return;

        _transport.Transport = "http";
        _transport.FallbackFrom = fallback ? "websocket" : null;
        _transport.Reason = reason;
    }

    public void StartWebSocket()
    {
        if (_transport is null)
            return;

        _transport.Transport = "websocket";
        _transport.HandshakeStatus = null;
    }

    public void RecordHandshake(ChatGptResponsesWebSocketHandshake handshake)
    {
        _transport?.HandshakeStatus = handshake.StatusCode;
        if (!handshake.Succeeded)
            Record("failed", handshakeStatus: handshake.StatusCode);
    }

    public void Record(string outcome, ChatGptResponsesWebSocketRequest.Frame? frame = null,
        bool reused = false, int? handshakeStatus = null)
    {
        if (_context?.Diagnostics is not { } diagnostics)
            return;

        var properties = new Dictionary<string, object?>
        {
            ["sessionKey"] = _context.CurrentIdentity.CurrentThreadId,
            ["outcome"] = outcome
        };
        if (_context.CurrentIdentity.TurnId is { } turnId)
            properties["turnId"] = turnId;
        if (Attempt is not null)
        {
            properties["requestIndex"] = Attempt.RequestIndex;
            properties["attemptNumber"] = Attempt.AttemptNumber;
        }
        if (handshakeStatus is not null)
            properties["handshakeStatus"] = handshakeStatus;
        if (frame is not null)
        {
            properties["connectionReused"] = reused;
            properties["continuation"] = frame.Mode;
            properties["continuationReason"] = frame.Reason;
            properties["frameBytes"] = (long)frame.Utf8.Length;
        }

        diagnostics.Record(new ModelRuntimeDiagnostic(ChatGptResponsesWebSocketHandler.DiagnosticName, properties));
    }
}
