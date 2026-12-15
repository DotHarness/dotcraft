using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

public sealed partial class CompactionPipeline
{
    internal bool PrecomputeEnabled => _config.AutoCompactEnabled && _config.PrecomputeCompactionEnabled;

    internal bool ShouldPrecompute(long inputTokens) =>
        inputTokens >= (long)EffectiveContextWindow * 85 / 100 && inputTokens < _config.AutoCompactThreshold();

    internal string PrecomputeSettings => $"{_config.AutoCompactThreshold()}:{_config.ContextWindow}:" +
        $"{_config.SummaryMaxOutputTokens}:{_config.KeepRecentMinTokens}:{_config.KeepRecentMinGroups}:{_config.KeepRecentMaxTokens}";

    internal bool CanPrepareLocal(string threadId) =>
        !_failures.IsTripped(threadId) &&
        ReferenceEquals(CompactionSummarizerCatalog.Resolve(_contributions, threadId), CompactionSummarizerCatalog.BuiltIn);

    internal async Task<PreparedCompaction?> PrepareLocalAsync(
        PromptRequestSnapshot snapshot, CancellationToken cancellationToken)
    {
        var summary = await _summarizers.Partial.PrepareAsync(snapshot, cancellationToken).ConfigureAwait(false);
        return summary is null ? null : new PreparedCompaction(Summary: summary, MessageCount: snapshot.Messages.Count);
    }

    internal bool CanReuseLocal(CompactionExecutionRequest request) =>
        CanPrepareLocal(request.ThreadId) && (request.Trigger == CompactionTrigger.Reactive
            ? _config.ReactiveCompactEnabled
            : !ShouldRunColdCacheMicro(request.LastAssistantTimestampUtc) ||
              _micro.Run(request.NeutralHistory, request.LastAssistantTimestampUtc).Trigger == MicroCompactTrigger.None);

    internal CompactionExecutionResult? RestoreLocal(
        CompactionExecutionRequest request, PreparedLocalSummary summary, bool afterExpiry)
    {
        var partial = _summarizers.Partial.TryRestore(summary, request.NeutralHistory, afterExpiry);
        if (partial is null)
            return null;

        List<ChatMessage> history = [CompactionSummaryMessage.Create(partial.FormattedSummary), .. partial.PreservedTail];
        var after = AddRequestOverhead(MessageTokenEstimator.Estimate(history),
            EstimateRequestOverheadTokens(request.NeutralHistory, request.InputTokenHint));
        var before = (int)Math.Clamp(request.InputTokenHint, 0, int.MaxValue);
        return new CompactionExecutionResult(
            new CompactionStatus(CompactionOutcome.Partial, before, after, EvaluateThreshold(before), EvaluateThreshold(after)),
            CompactionBackendIds.LocalSummary, new CompactionReplacement.Neutral(history));
    }
}
