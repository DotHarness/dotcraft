using DotCraft.Agents;

namespace DotCraft.Context.Compaction;

internal sealed record IdleCompactionRequest(
    DateTimeOffset SentAt,
    long InputTokens,
    string Key,
    PromptRequestSnapshot Snapshot,
    ProviderConversationIdentity Identity,
    IModelRuntimeDiagnostics? Diagnostics);

internal sealed record ExpiredCacheSummary(string Key, PreparedCompaction Candidate, string Reason);

internal sealed partial class CompactionPrecomputer
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromHours(1);
    private static readonly TimeSpan Lead = TimeSpan.FromMinutes(6);
    private static readonly TimeSpan LateTolerance = TimeSpan.FromMinutes(1);
    private ITimer? _idleTimer;
    private IdleCompactionRequest? _idle;
    private bool _idleOnly;
    internal TimeProvider Clock { get; } = clock ?? TimeProvider.System;

    internal bool HasPendingOrIdle
    {
        get
        {
            lock (_gate)
                return _idle is not null || _task is { IsCompleted: false };
        }
    }

    internal void ArmIdle(IdleCompactionRequest request, CompactionPipeline pipeline, Func<bool> stillIdle)
    {
        lock (_gate)
        {
            if (_disposed)
                return;
            Load(request.Key);
            var due = request.SentAt + Lifetime - Lead;
            var delay = due - Clock.GetUtcNow();
            if (_task is null && delay < -LateTolerance)
                return;

            _idle = request;
            WatchConfig();
            if (_task is not null)
                return;

            using (ExecutionContext.SuppressFlow())
                _idleTimer = Clock.CreateTimer(_ =>
                {
                    try
                    {
                        lock (_gate)
                        {
                            if (!ReferenceEquals(_idle, request) || Clock.GetUtcNow() > due + LateTolerance || !stillIdle())
                                return;

                            Start(request.Key, request.Identity, request.Diagnostics,
                                ct => pipeline.PrepareLocalAsync(request.Snapshot, ct), idleOnly: true);
                        }
                    }
                    catch (Exception) { Log("idle_start_failed"); }
                }, null, delay < TimeSpan.Zero ? TimeSpan.Zero : delay, Timeout.InfiniteTimeSpan);
        }
    }

    internal ExpiredCacheSummary? EndIdle()
    {
        lock (_gate)
        {
            if (_idle is not { } request)
                return null;

            ExpiredCacheSummary? expired = null;
            if (_key == request.Key && _task is { IsCompletedSuccessfully: true } &&
                _task.Result is { Summary: { } summary } ready)
            {
                var lastActivity = request.SentAt;
                if (_started > lastActivity && summary.CachedInputTokens >= request.InputTokens)
                    lastActivity = _started;
                if (Clock.GetUtcNow() >= lastActivity + Lifetime && CompactionPrompts.IsStructuredSummary(summary.FormattedSummary))
                    expired = new(request.Key, ready, _idleOnly ? "idle" : "cacheExpired");
            }

            if (_idleOnly || _task is null)
                Cancel();
            else
                ClearIdle();
            return expired;
        }
    }

    private void ClearIdle()
    {
        _idleTimer?.Dispose();
        _idleTimer = null;
        _idle = null;
    }
}
