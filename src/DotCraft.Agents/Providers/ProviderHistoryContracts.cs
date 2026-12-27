using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

/// <summary>Source classifications for opaque provider-history entries.</summary>
public enum ProviderHistoryEntrySource
{
    LocalInput,
    ProviderOutput
}

/// <summary>Provider and Session identity carried by a history operation.</summary>
public sealed record ProviderHistoryIdentity(
    string ProviderId,
    string Protocol,
    int SchemaVersion,
    string ThreadId,
    string? TurnId,
    string GenerationId,
    string ContextWindowId)
{
    public string? Model { get; init; }
}

/// <summary>An opaque provider-native history item with a stable ledger identity.</summary>
public sealed record ProviderHistoryItem(string EntryId, JsonElement Payload);

/// <summary>An immutable provider-native history snapshot loaded by Session Core.</summary>
public sealed record OpaqueProviderHistorySnapshot(
    ProviderHistoryIdentity Identity,
    IReadOnlyList<ProviderHistoryItem> Items,
    string? CoveredThroughTurnId,
    bool IsNativeCompacted = false);

/// <summary>Persists opaque provider-native history without interpreting provider payloads.</summary>
public interface IProviderHistorySink
{
    ValueTask AppendAsync(
        ProviderHistoryIdentity identity,
        ProviderHistoryEntrySource source,
        string? attemptId,
        IReadOnlyList<ProviderHistoryItem> items,
        CancellationToken cancellationToken);

    ValueTask ReplaceAsync(
        ProviderHistoryIdentity identity,
        string? coveredThroughTurnId,
        string reason,
        IReadOnlyList<ProviderHistoryItem> items,
        CancellationToken cancellationToken);

    ValueTask AbortAttemptAsync(
        ProviderHistoryIdentity identity,
        string attemptId,
        CancellationToken cancellationToken);
}

/// <summary>Coordinates provider-owned history with generic retry and tool-loop middleware.</summary>
public interface IProviderConversationHistory
{
    bool IsNativeCompacted { get; }

    /// <summary>Appends model-visible local input outside a sampling request, without replacing native history.</summary>
    ValueTask AppendLocalInputAsync(
        IReadOnlyList<ChatMessage> messages,
        CancellationToken cancellationToken);

    /// <param name="coveredThroughTurnId">The newest Turn the replacement covers; null means the conversation's current Turn.</param>
    ValueTask HistoryReplacedAsync(
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        string reason,
        CancellationToken cancellationToken,
        string? coveredThroughTurnId = null);

    void MarkProjectionCovered(IReadOnlyList<ChatMessage> samplingMessages);

    string? BeginAttempt();

    ValueTask AbortAttemptAsync(string? attemptId, CancellationToken cancellationToken);

    void EndAttempt(string? attemptId);

    OpaqueProviderHistorySnapshot CaptureOpaqueSnapshot();

    bool TryEstimateActiveContextTokens(
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        out long tokens)
    {
        tokens = 0;
        return false;
    }
}

/// <summary>Creates a provider-owned history session over a Core-owned opaque sink.</summary>
public interface IProviderHistorySessionFactory
{
    IProviderConversationHistory CreateSession(
        EffectiveModelRuntime runtime,
        ProviderConversationIdentity conversationIdentity,
        OpaqueProviderHistorySnapshot snapshot,
        IReadOnlyList<ChatMessage> coveredMessages,
        IProviderHistorySink? sink);
}

/// <summary>Provider-neutral lifecycle phases at which native history may be compacted.</summary>
public enum ProviderCompactionPhase
{
    PreTurn,
    MidTurn,
    PostTurn,
    Manual,
    Reactive
}

/// <summary>Opaque provider-native input captured for a compaction backend.</summary>
public sealed record ProviderNativeCompactionInput(
    IReadOnlyList<ProviderHistoryItem> Items,
    int CoveredMessageCount,
    string? CoveredThroughTurnId,
    int? RequestTokenLimit = null)
{
    public ProviderCompactionPhase Phase { get; init; }
    public string? PrecomputeBoundary { get; init; }
}

public interface IProviderPrecomputeBridge
{
    /// <summary>Freeze the input before appending the response, but materialize it only if usage warrants preparation.</summary>
    Lazy<ProviderNativeCompactionInput?>? CapturePrecomputeInput();

    ValueTask<ProviderNativeCompactionReplacement?> TryMergePrecomputedAsync(
        string boundary,
        ProviderNativeCompactionReplacement prepared,
        ProviderCompactionPhase phase,
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        CancellationToken cancellationToken);
}

/// <summary>Opaque provider-native history produced by a compaction backend.</summary>
public sealed record ProviderNativeCompactionReplacement(
    string Protocol,
    IReadOnlyList<ProviderHistoryItem> Items,
    int CoveredMessageCount,
    string? CoveredThroughTurnId,
    long EstimatedTokensAfter)
{
    public IReadOnlyList<ChatMessage> InitialContext { get; init; } = [];
    public IReadOnlyList<ChatMessage> PreviousContext { get; init; } = [];
    public IReadOnlyList<ChatMessage> PendingInput { get; init; } = [];
    public string? ResponseId { get; init; }
    public string? ResponseModel { get; init; }
    public UsageDetails? Usage { get; init; }
}

/// <summary>Bridges Core-owned compaction policy to provider-owned native history.</summary>
public interface IProviderCompactionBridge
{
    ValueTask<ProviderNativeCompactionInput> CaptureInputAsync(
        ProviderCompactionPhase phase,
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        CancellationToken cancellationToken);

    ValueTask ReplaceAsync(
        ProviderNativeCompactionReplacement replacement,
        CancellationToken cancellationToken);

    long EstimateContextTokens(
        ProviderNativeCompactionInput snapshot,
        IReadOnlyList<ChatMessage> pendingTail,
        ChatOptions? options);
}
