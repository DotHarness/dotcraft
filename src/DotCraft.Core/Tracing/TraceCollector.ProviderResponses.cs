using DotCraft.Sessions;

namespace DotCraft.Tracing;

public sealed partial class TraceCollector
{
    private void RecordWebSocketDiagnostic(string sessionKey, IReadOnlyDictionary<string, object?> properties)
    {
        string[] fields =
        [
            "turnId", "requestIndex", "attemptNumber", "outcome", "connectionReused",
            "continuation", "continuationReason", "frameBytes", "handshakeStatus"
        ];
        var metadata = fields.Where(properties.ContainsKey).ToDictionary(key => key, key => properties[key]);
        metadata["eventType"] = "openai.responses.websocket";
        store.Record(new TraceEvent
        {
            Type = TraceEventType.ProviderResponseDiagnostic,
            SessionKey = sessionKey,
            RequestIndex = Read<int?>(properties, "requestIndex"),
            Content = "Responses WebSocket",
            MetadataJson = SerializeMetadata(metadata)
        });
    }

    public void RecordStreamAttemptDiagnostic(
        string sessionKey,
        ModelStreamAttemptDiagnostic diagnostic,
        DateTimeOffset? timestamp = null)
    {
        ArgumentNullException.ThrowIfNull(diagnostic);
        store.Record(new TraceEvent
        {
            Type = TraceEventType.ProviderResponseDiagnostic,
            SessionKey = sessionKey,
            Timestamp = timestamp ?? DateTimeOffset.UtcNow,
            Content = $"Provider stream attempt {diagnostic.AttemptNumber}: {diagnostic.Outcome}",
            RequestIndex = diagnostic.RequestIndex,
            DurationMs = diagnostic.DurationMs,
            MetadataJson = SerializeMetadata(new
            {
                eventType = "stream_attempt",
                turnId = diagnostic.TurnId,
                requestIndex = diagnostic.RequestIndex,
                transport = diagnostic.Transport,
                fallbackFrom = diagnostic.FallbackFrom,
                reason = diagnostic.Reason,
                handshakeStatus = diagnostic.HandshakeStatus,
                attemptNumber = diagnostic.AttemptNumber,
                retryLimit = diagnostic.RetryLimit,
                outcome = diagnostic.Outcome,
                retryDecision = diagnostic.RetryDecision,
                failureKind = diagnostic.FailureKind,
                durationMs = diagnostic.DurationMs,
                visibleOutputEmitted = diagnostic.VisibleOutputEmitted,
                statusCode = diagnostic.StatusCode,
                requestId = diagnostic.RequestId,
                sessionIdHash = diagnostic.SessionIdHash,
                threadIdHash = diagnostic.ThreadIdHash,
                promptCacheKeyHash = diagnostic.PromptCacheKeyHash
            })
        });
    }

    public void RecordProviderResponseDiagnostic(
        string sessionKey,
        string providerProtocol,
        string eventType,
        string? responseId,
        string? modelId,
        string? status,
        string? incompleteReason,
        string? rawFinishReason,
        bool usagePresent,
        int? requestIndex = null,
        bool metadataExtractionFailed = false,
        DateTimeOffset? timestamp = null,
        string[]? outputTypes = null,
        int? outputTextLength = null)
    {
        store.Record(new TraceEvent
        {
            Type = TraceEventType.ProviderResponseDiagnostic,
            SessionKey = sessionKey,
            Timestamp = timestamp ?? DateTimeOffset.UtcNow,
            Content = string.IsNullOrWhiteSpace(incompleteReason)
                ? $"{providerProtocol} {eventType}"
                : $"{providerProtocol} {eventType}: {incompleteReason}",
            ResponseId = responseId,
            ModelId = modelId,
            FinishReason = rawFinishReason,
            RequestIndex = requestIndex,
            MetadataJson = SerializeMetadata(new
            {
                providerProtocol,
                eventType,
                status,
                incompleteReason,
                rawFinishReason,
                usagePresent,
                metadataExtractionFailed,
                outputTypes,
                outputTextLength
            })
        });
    }

    public void RecordPromptCacheWarm(
        string sessionKey,
        string outcome,
        TokenUsageSnapshot? usage = null,
        string? turnId = null,
        string? failureReason = null,
        DateTimeOffset? timestamp = null)
    {
        store.Record(new TraceEvent
        {
            Type = TraceEventType.ProviderResponseDiagnostic,
            SessionKey = sessionKey,
            Timestamp = timestamp ?? DateTimeOffset.UtcNow,
            Content = $"Prompt cache warm: {outcome}",
            MetadataJson = SerializeMetadata(new
            {
                eventType = "prompt_cache_warm",
                outcome,
                turnId,
                inputTokens = usage?.InputTokens,
                cachedInputTokens = usage?.CachedInputTokens,
                cacheWriteInputTokens = usage?.CacheWriteInputTokens,
                outputTokens = usage?.OutputTokens,
                failureReason
            })
        });
    }
}
