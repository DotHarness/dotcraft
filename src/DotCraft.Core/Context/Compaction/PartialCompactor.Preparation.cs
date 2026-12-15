using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal sealed record PreparedLocalSummary(int PrefixCount, string PrefixFingerprint, string FormattedSummary)
{
    internal bool RefreshedCache { get; init; }
}

public sealed partial class PartialCompactor
{
    internal async Task<PreparedLocalSummary?> PrepareAsync(
        PromptRequestSnapshot snapshot,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (snapshot.SnapshotInvalidReason is not null ||
            CompactionHistoryPreparation.SnapshotFailure(snapshot, snapshot.Messages, _maintenanceForkRunner is not null) is not null)
            return null;

        var conversation = CompactionHistoryPreparation.Conversation(snapshot.Messages);
        var split = CalculateSplitIndex(conversation, _config);
        if (!HasSafeBoundary(conversation, split))
            return null;

        var fingerprint = MessageTokenEstimator.ComputePrefixFingerprint(conversation, split);
        var boundary = CompactionHistoryPreparation.OriginalBoundary(snapshot.Messages, split);
        var fork = await RunSnapshotForkAsync(snapshot, boundary, conversation.Skip(split).ToArray(), [], cancellationToken);
        if (fork.FallbackReason is not null || string.IsNullOrWhiteSpace(fork.Text) ||
            CompactionSummaryBudget.ExceedsMaxOutputTokens(fork.Text, _config))
            return null;

        var formatted = CompactionPrompts.FormatCompactSummary(fork.Text);
        return CompactionPrompts.HasSummaryContent(formatted)
            ? new PreparedLocalSummary(split, fingerprint, formatted)
            {
                RefreshedCache = fork.TokenUsage is { CachedInputTokens: > 0 } or { CacheWriteInputTokens: > 0 }
            }
            : null;
    }

    internal CompactionSummary? TryRestore(
        PreparedLocalSummary prepared, IReadOnlyList<ChatMessage> history, bool afterExpiry = false)
    {
        var conversation = CompactionHistoryPreparation.Conversation(history);
        var split = prepared.PrefixCount;
        if (!CompactionPrompts.HasSummaryContent(prepared.FormattedSummary) ||
            CompactionSummaryBudget.ExceedsMaxOutputTokens(prepared.FormattedSummary, _config) ||
            !HasSafeBoundary(conversation, split))
            return null;

        var normalized = MessageGrouper.NormalizeFunctionCallArguments(conversation.Take(split).ToArray());
        if (MessageTokenEstimator.ComputePrefixFingerprint(normalized, split) != prepared.PrefixFingerprint)
            return null;

        var tail = conversation.Skip(split).ToArray();
        return new CompactionSummary(
            CompactionPrompts.GetPreparedSummaryMessage(prepared.FormattedSummary, afterExpiry),
            CompactionHistoryPreparation.Replacement(tail, _chatClient.GetService<IProviderHistoryRewritePolicy>()));
    }

    private static bool HasSafeBoundary(IReadOnlyList<ChatMessage> conversation, int split)
    {
        if (split <= 0 || split >= conversation.Count || conversation[split].Role != ChatRole.Assistant)
            return false;

        var pending = new HashSet<string>(StringComparer.Ordinal);
        string? lastAssistantId = null;
        for (var i = 0; i < conversation.Count; i++)
        {
            var message = conversation[i];
            if (i == split && (pending.Count > 0 ||
                (!string.IsNullOrEmpty(lastAssistantId) && message.MessageId == lastAssistantId)))
                return false;

            if (message.Role == ChatRole.Assistant)
                lastAssistantId = message.MessageId;

            foreach (var content in message.Contents)
            {
                if (content is FunctionCallContent call && !pending.Add(call.CallId))
                    return false;
                if (content is FunctionResultContent result && !pending.Remove(result.CallId))
                    return false;
            }
        }
        return pending.Count == 0;
    }
}
