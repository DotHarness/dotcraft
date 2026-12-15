using Microsoft.Extensions.AI;
using DotCraft.Agents;
using DotCraft.Context;
using DotCraft.Context.Compaction;

namespace DotCraft.Sessions;

internal sealed class PreSamplingCompactionRuntimeContext
{
    public required Func<
        IReadOnlyList<ChatMessage>,
        ChatOptions?,
        CancellationToken,
        Task<CompactionExecutionResult?>> TryCompactAsync { get; init; }

    public Func<
        IReadOnlyList<ChatMessage>,
        PromptRequestSnapshot,
        ChatOptions?,
        CancellationToken,
        Task<CompactionExecutionResult?>>? TryCompactWithSnapshotAsync { get; init; }

    public string? ProviderId { get; init; }

    public string? Mode { get; init; }

    public string? ThreadId { get; init; }

    public string? TurnId { get; init; }

    public int? EstimatedInputTokens { get; init; }

    public ProviderMessageOrigin? TargetOrigin { get; init; }

    public Action<ChatResponse, UsageContent?>? SamplingSucceeded { get; init; }

    public Func<PromptRequestSnapshot, CancellationToken, Task>? CaptureSnapshotAsync { get; init; }
}

internal static class PreSamplingCompactionRuntimeScope
{
    private static readonly AsyncLocal<PreSamplingCompactionRuntimeContext?> CurrentContext = new();

    public static PreSamplingCompactionRuntimeContext? Current => CurrentContext.Value;

    public static IDisposable Set(PreSamplingCompactionRuntimeContext context)
    {
        var previous = CurrentContext.Value;
        CurrentContext.Value = context;
        var foundationScope = StreamingSamplingRuntimeScope.Set(
            (messages, options, cancellationToken) => PrepareAsync(context, messages, options, cancellationToken));
        return new Scope(previous, foundationScope);
    }

    private static async Task<StreamingSamplingPreparation> PrepareAsync(
        PreSamplingCompactionRuntimeContext compaction,
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        CancellationToken cancellationToken)
    {
        var snapshotBeforeCompaction = PromptRequestSnapshot.Capture(
            messages,
            options,
            compaction.ProviderId,
            compaction.Mode,
            compaction.ThreadId,
            compaction.TurnId,
            compaction.EstimatedInputTokens);
        var execution = compaction.TryCompactWithSnapshotAsync is { } compactWithSnapshot
            ? await compactWithSnapshot(messages, snapshotBeforeCompaction, options, cancellationToken)
            : await compaction.TryCompactAsync(messages, options, cancellationToken);
        var neutralReplacement = execution?.Replacement as CompactionReplacement.Neutral;
        var messagesToSanitize = neutralReplacement?.Messages
            ?? (execution?.RestoredContext is { } context ? [.. messages, .. context] : messages);
        var preparedMessages = compaction.TargetOrigin is { } targetOrigin
            ? ModelRequestHistorySanitizer.Sanitize(messagesToSanitize, targetOrigin)
            : ModelRequestHistorySanitizer.Sanitize(messagesToSanitize);

        return new StreamingSamplingPreparation(
            preparedMessages,
            NeutralHistoryWasReplaced: neutralReplacement != null,
            HistoryWasReplaced: execution?.Replacement != null)
        {
            NeutralHistoryReplacement = neutralReplacement?.Messages,
            SamplingSucceeded = compaction.SamplingSucceeded,
            CaptureRequestAsync = compaction.CaptureSnapshotAsync is { } capture
                ? (requestMessages, captureCt) => capture(
                    PromptRequestSnapshot.Capture(
                        requestMessages,
                        options,
                        compaction.ProviderId,
                        compaction.Mode,
                        compaction.ThreadId,
                        compaction.TurnId,
                        compaction.EstimatedInputTokens),
                    captureCt)
                : null
        };
    }

    private sealed class Scope(
        PreSamplingCompactionRuntimeContext? previous,
        IDisposable foundationScope) : IDisposable
    {
        public void Dispose()
        {
            foundationScope.Dispose();
            CurrentContext.Value = previous;
        }
    }
}
