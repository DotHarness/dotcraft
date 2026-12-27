using DotCraft.Agents;

namespace DotCraft.Sessions;

internal sealed class ContextHandoffRetry(string windowId, bool sourceRejected)
{
    private ProviderRetryDeadline? _deadline;
    private bool _rejected = sourceRejected;
    private int _failures;

    public string WindowId { get; } = windowId;

    public bool CanAttempt(int maxFailures) =>
        !_rejected && _failures < Math.Max(1, maxFailures)
        && (_deadline is null || _deadline.Remaining == TimeSpan.Zero);

    public void RecordSourceFailure(ProviderFailure failure)
    {
        var deadline = failure.RetryDeadline;
        if (failure.ResetsAt is { } reset)
        {
            var delay = reset - DateTimeOffset.UtcNow;
            if (delay > (deadline?.Remaining ?? TimeSpan.Zero))
                deadline = ProviderRetryDeadline.FromDelay(delay);
        }

        if (failure.Kind == ProviderFailureKind.Unauthorized
            || (failure.Kind == ProviderFailureKind.UsageLimitExceeded && deadline is null))
            _rejected = true;

        if (deadline is not null && (_deadline is null || deadline.Remaining > _deadline.Remaining))
            _deadline = deadline;
    }

    public void RecordHandoff(bool succeeded, ProviderFailure? failure)
    {
        if (succeeded)
        {
            _failures = 0;
            _deadline = null;
            return;
        }

        _failures++;
        if (failure is not null)
            RecordSourceFailure(failure);
    }
}
