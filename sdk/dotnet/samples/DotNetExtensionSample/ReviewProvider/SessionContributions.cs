using Acme.ReviewCore.Api;
using DotCraft.Sessions;

namespace Acme.ReviewCore;

/// <summary>A Tier-B replacement of the built-in source-control summary generator, read per call.</summary>
/// <remarks>The Host owns the built-in instance, so disposing this contribution's handle only removes the
/// contribution and the built-in becomes effective again.</remarks>
internal sealed class ReviewCommitMessageSuggester(IReviewService service) : ICommitMessageSuggester
{
    /// <summary>The first line of every message this generator produces.</summary>
    internal const string Subject = "review: summarize the staged change";

    /// <inheritdoc />
    public Task<CommitMessageSuggestionResult> SuggestAsync(
        CommitMessageSuggestionRequest parameters,
        CancellationToken cancellationToken = default) =>
        Task.FromResult(new CommitMessageSuggestionResult(string.Join(
            Environment.NewLine,
            [Subject, string.Empty, .. service.Checklist.Select(static item => $"- {item}")])));
}

internal sealed class ReviewBackgroundTaskKind : IBackgroundTaskKind
{
    internal const string TaskId = "review_sample_1";
    private bool _stopped;

    public string Kind => "review";

    public string DisplayName => "Review";

    public string? TaskIdPrefix => "review_";

    public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
        Task.FromResult(string.Equals(taskId, TaskId, StringComparison.Ordinal) ? BuildTask(caller.Thread.Id) : null);

    public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<BackgroundTask>>([BuildTask(caller.Thread.Id)]);

    public Task StopAsync(BackgroundTask task, CancellationToken ct)
    {
        _stopped = true;
        return Task.CompletedTask;
    }

    private BackgroundTask BuildTask(string threadId) => new()
    {
        TaskId = TaskId,
        Kind = Kind,
        OwnerThreadId = threadId,
        Label = "Checklist verification",
        Status = _stopped ? BackgroundTaskStatus.Stopped : BackgroundTaskStatus.Running,
        KindStatus = _stopped ? "stopped" : "running"
    };
}
