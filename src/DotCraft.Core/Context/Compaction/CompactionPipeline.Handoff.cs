using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

public sealed partial class CompactionPipeline
{
    private string? _handoffWindowId;
    private ProviderRetryDeadline? _handoffRetry;

    private CompactionFailureTracker SelectHandoffWindow(string threadId, string windowId, bool sourceRejected = false)
    {
        var failures = GetBackendFailureTracker(CompactionBackendIds.ContextHandoff);
        if (_handoffWindowId != windowId)
        {
            _handoffWindowId = windowId;
            _handoffRetry = null;
            if (sourceRejected)
                failures.Trip(threadId);
            else
                failures.Forget(threadId);
        }

        return failures;
    }

    internal bool CanSummarizeProviderWindow(string threadId, string windowId, bool sourceRejected)
    {
        var failures = SelectHandoffWindow(threadId, windowId, sourceRejected);
        return !failures.IsTripped(threadId) && (_handoffRetry is null || _handoffRetry.Remaining == TimeSpan.Zero);
    }

    internal void RecordSourceFailure(string threadId, string windowId, ProviderFailure failure)
    {
        var failures = SelectHandoffWindow(threadId, windowId);
        ApplySourceRestriction(threadId, failures, failure);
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

        if (failure is null || !ApplySourceRestriction(threadId, failures, failure))
            failures.RecordFailure(threadId);

        return (null, reason);
    }

    private bool ApplySourceRestriction(string threadId, CompactionFailureTracker failures, ProviderFailure failure)
    {
        _handoffRetry = failure.RetryDeadline;
        if (failure.ResetsAt is { } reset)
        {
            var delay = reset - DateTimeOffset.UtcNow;
            if (delay > (_handoffRetry?.Remaining ?? TimeSpan.Zero))
                _handoffRetry = ProviderRetryDeadline.FromDelay(delay);
        }

        if (failure.Kind == ProviderFailureKind.Unauthorized
            || (failure.Kind == ProviderFailureKind.UsageLimitExceeded && _handoffRetry is null))
        {
            failures.Trip(threadId);
            return true;
        }

        return false;
    }
}
