using System.Runtime;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private const long IdleLohCompactThresholdBytes = 128L * 1024 * 1024;
    private const long IdleLohCompactCommittedThresholdBytes = 512L * 1024 * 1024;
    internal static readonly TimeSpan ThreadIdleUnloadDelay = TimeSpan.FromSeconds(60);
    internal static readonly TimeSpan SubscribedIdleTrimDelay = TimeSpan.FromMinutes(5);

    public IAsyncDisposable StartIdleThreadUnloading() => new IdleThreadUnloader(this);

    internal async Task<int> UnloadIdleThreadsAsync(DateTimeOffset now, TimeSpan idleFor)
    {
        var unloaded = 0;
        var trimmed = 0;
        foreach (var runtime in _runtimeRegistry.Values)
        {
            if (CanUnload(runtime, now, idleFor))
            {
                bool removed;
                try
                {
                    removed = await runtime.Commands.InvokeAsync(_ =>
                    {
                        if (!CanUnload(runtime, now, idleFor) || !_runtimeRegistry.TryRemove(runtime))
                            return Task.FromResult(false);
                        runtime.Commands.Close();
                        return Task.FromResult(true);
                    }).ConfigureAwait(false);
                }
                catch (ObjectDisposedException)
                {
                    continue;
                }

                if (!removed)
                    continue;
                persistence.ReleaseResidentHistory(runtime.Thread.Id);
                await persistence.CloseRolloutWriterAsync(runtime.Thread.Id).ConfigureAwait(false);
                agentFactory.RemoteToolHostClient?.ForgetThread(runtime.Thread.Id);
                await runtime.DisposeAsync().ConfigureAwait(false);
                unloaded++;
                continue;
            }

            if (CanTrimSubscribedIdle(runtime, now))
            {
                bool didTrim;
                try
                {
                    didTrim = await runtime.Commands.InvokeAsync(_ =>
                    {
                        if (!CanTrimSubscribedIdle(runtime, now))
                            return Task.FromResult(false);
                        runtime.LastPromptRequest = null;
                        runtime.ResidentModelHistory = null;
                        return Task.FromResult(true);
                    }).ConfigureAwait(false);
                }
                catch (ObjectDisposedException)
                {
                    continue;
                }

                if (!didTrim)
                    continue;
                persistence.ReleaseResidentHistory(runtime.Thread.Id);
                await persistence.CloseRolloutWriterAsync(runtime.Thread.Id).ConfigureAwait(false);
                trimmed++;
            }
        }

        if (unloaded > 0 || trimmed > 0)
        {
            var gcInfo = GC.GetGCMemoryInfo();
            if (gcInfo.FragmentedBytes >= IdleLohCompactThresholdBytes
                || gcInfo.TotalCommittedBytes >= IdleLohCompactCommittedThresholdBytes)
            {
                GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
                GC.Collect(2, GCCollectionMode.Aggressive, blocking: true, compacting: true);
            }
        }

        return unloaded;
    }

    private bool CanTrimSubscribedIdle(ThreadRuntime runtime, DateTimeOffset now) =>
        runtime.Broker.HasSubscribers
        && (runtime.LastPromptRequest is not null || runtime.ResidentModelHistory is not null)
        && runtime.Precomputer?.HasPendingOrIdle != true
        && IsIdleFor(runtime, now, SubscribedIdleTrimDelay);

    private bool CanUnload(ThreadRuntime runtime, DateTimeOffset now, TimeSpan idleFor) =>
        !runtime.Broker.HasSubscribers
        && IsIdleFor(runtime, now, idleFor);

    private bool IsIdleFor(ThreadRuntime runtime, DateTimeOffset now, TimeSpan idleFor)
    {
        var thread = runtime.Thread;
        if (!runtime.Materialized
            || thread.Ephemeral
            || IsPendingPermanentDeletion(thread.Id)
            || !runtime.Turns.IsEmpty
            || runtime.Maintenance != null
            || runtime.GoalContinuationStarting
            || HasBackgroundWork(thread.Id)
            || thread.Turns.Any(static turn =>
                turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput))
        {
            return false;
        }

        var lastActivity = runtime.LastAccessAt > runtime.Broker.LastActivityAt
            ? runtime.LastAccessAt
            : runtime.Broker.LastActivityAt;
        return now - lastActivity >= idleFor;
    }

    private sealed class IdleThreadUnloader : IAsyncDisposable
    {
        private readonly CancellationTokenSource _stop = new();
        private readonly Task _loop;

        public IdleThreadUnloader(SessionService owner) => _loop = RunAsync(owner, _stop.Token);

        private static async Task RunAsync(SessionService owner, CancellationToken ct)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
            try
            {
                while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
                {
                    try
                    {
                        await owner.UnloadIdleThreadsAsync(DateTimeOffset.UtcNow, ThreadIdleUnloadDelay).ConfigureAwait(false);
                    }
                    catch (Exception ex)
                    {
                        owner.Logger?.LogWarning(ex, "Unloading idle threads failed.");
                    }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
            }
        }

        public async ValueTask DisposeAsync()
        {
            await _stop.CancelAsync().ConfigureAwait(false);
            await _loop.ConfigureAwait(false);
            _stop.Dispose();
        }
    }
}
