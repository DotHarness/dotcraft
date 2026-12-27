using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

public sealed partial class CompactionPipeline
{
    private string? _handoffGeneration;
    private ProviderRetryDeadline? _handoffRetry;

    internal bool CanSummarizeProviderWindow(string threadId, string generationId)
    {
        var failures = GetBackendFailureTracker(CompactionBackendIds.ContextHandoff);
        if (_handoffGeneration != generationId)
        {
            _handoffGeneration = generationId;
            _handoffRetry = null;
            failures.Forget(threadId);
        }

        return !failures.IsTripped(threadId) && (_handoffRetry is null || _handoffRetry.Remaining == TimeSpan.Zero);
    }

    internal async Task<(string? Summary, string? Reason)> SummarizeProviderWindowAsync(
        IReadOnlyList<AITool>? tools,
        string threadId,
        CancellationToken cancellationToken)
    {
        var failures = GetBackendFailureTracker(CompactionBackendIds.ContextHandoff);
        var (summary, reason, failure) = await _summarizers.Full.SummarizeProviderWindowAsync(
            tools, threadId, cancellationToken).ConfigureAwait(false);
        if (summary is not null)
        {
            failures.RecordSuccess(threadId);
            _handoffRetry = null;
            return (summary, null);
        }

        _handoffRetry = failure?.RetryDeadline;
        if (failure?.ResetsAt is { } reset)
        {
            var delay = reset - DateTimeOffset.UtcNow;
            if (delay > (_handoffRetry?.Remaining ?? TimeSpan.Zero))
                _handoffRetry = ProviderRetryDeadline.FromDelay(delay);
        }

        if (failure?.Kind == ProviderFailureKind.Unauthorized
            || (failure?.Kind == ProviderFailureKind.UsageLimitExceeded && _handoffRetry is null))
            failures.Trip(threadId);
        else
            failures.RecordFailure(threadId);

        return (null, reason);
    }
}
