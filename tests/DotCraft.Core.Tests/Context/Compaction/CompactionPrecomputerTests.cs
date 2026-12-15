using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context.Compaction;
using Xunit;

namespace DotCraft.Tests.Context.Compaction;

public sealed class CompactionPrecomputerTests
{
    private static readonly ProviderConversationIdentity Identity =
        new("thread", "thread", null, null, "turn", "window", ProviderRequestKind.Turn, 0, "chat", null);

    private static PreparedCompaction Result(string text) => new(new PreparedLocalSummary(1, "prefix", text));

    [Fact]
    public async Task TurningOffPreparationCancelsTheRequestAndDropsItsResult()
    {
        var config = new AppConfigMonitor(new AppConfig());
        using var owner = new CompactionPrecomputer("thread", null, null, config);
        var started = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var blocked = new TaskCompletionSource<PreparedCompaction?>(TaskCreationOptions.RunContinuationsAsynchronously);
        owner.Start("window", Identity, null, token =>
        {
            started.SetResult(token);
            return blocked.Task.WaitAsync(token);
        });
        var cancellation = await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var pending = owner.GetAsync("window", CancellationToken.None);
        config.Current.Compaction.PrecomputeCompactionEnabled = false;
        config.NotifyChanged("settings", ["compaction"]);
        Assert.Null(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.True(cancellation.IsCancellationRequested);
        Assert.Null(owner.Pending);
    }

    [Fact]
    public async Task CancelledWaiterDoesNotCancelSharedPreparation()
    {
        using var owner = new CompactionPrecomputer("thread", null, null);
        using var cancellation = new CancellationTokenSource();
        var ready = new TaskCompletionSource<PreparedCompaction?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        Task<PreparedCompaction?> Prepare(CancellationToken token)
        {
            Interlocked.Increment(ref calls);
            return ready.Task.WaitAsync(token);
        }

        owner.Start("window", Identity, null, Prepare);
        var cancelled = owner.GetAsync("window", cancellation.Token);
        owner.Start("window", Identity, null, Prepare);
        var pending = owner.GetAsync("window", CancellationToken.None);
        Assert.False(pending.IsCompleted);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled);
        ready.SetResult(Result("usable"));
        Assert.Equal(Result("usable"), await pending);
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task RollbackRejectsLateResultsAndDoesNotOverwriteNewCandidate()
    {
        using var owner = new CompactionPrecomputer("thread", null, null);
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var old = new TaskCompletionSource<PreparedCompaction?>(TaskCreationOptions.RunContinuationsAsynchronously);
        owner.Start("window", Identity, null, _ =>
        {
            started.SetResult();
            return old.Task;
        });
        await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var stale = owner.GetAsync("window", CancellationToken.None);
        owner.Invalidate("rollback");
        owner.Start("window", Identity, null, _ => Task.FromResult<PreparedCompaction?>(Result("new")));
        old.SetResult(Result("old"));
        Assert.Null(await stale);
        Assert.Equal(Result("new"), await owner.GetAsync("window", CancellationToken.None));
        Assert.Null(await owner.GetAsync("different shape", CancellationToken.None));
    }

    [Fact]
    public async Task BackgroundFailureIsAMissAndDoesNotRetryOnEverySamplingBoundary()
    {
        using var owner = new CompactionPrecomputer("thread", null, null);
        var calls = 0;
        for (var i = 0; i < 3; i++)
        {
            owner.Start("window", Identity, null, _ =>
            {
                Interlocked.Increment(ref calls);
                throw new IOException("provider unavailable");
            });
            Assert.Null(await owner.GetAsync("window", CancellationToken.None));
        }
        Assert.Equal(1, calls);
    }
}
