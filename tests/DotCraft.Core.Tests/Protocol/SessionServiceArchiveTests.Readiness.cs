using DotCraft.Sessions;
using DotCraft.Tests.Tools;
using DotCraft.Tools.BackgroundTerminals;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceArchiveTests
{
    [Fact]
    public async Task ArchiveListWaitsForDescendantCleanupAndFirstDeleteSucceeds()
    {
        await SeedAsync("root", 1);
        await SeedAsync("child", 1, parentId: "root");
        var timeout = TimeSpan.FromSeconds(10);
        var resources = new ThreadResources { BlockThreadId = "child" };
        var chat = new RecordingChatClient();
        await using var store = new ThreadStore(CraftPath);
        await using var factory = CreateFactory(chat, resources);
        await using var service = CreateService(factory, chat, store);
        await service.GetThreadAsync("root");
        var announced = new List<string>();
        service.ThreadStatusChangedForBroadcast = (id, _, status) =>
        {
            if (status == ThreadStatus.Archived)
                announced.Add(id);
        };

        var archive = service.ArchiveThreadAsync("root");
        try
        {
            await resources.Entered.Task.WaitAsync(timeout);
            Assert.False(archive.IsCompleted);
            Assert.Empty(await ListArchivedAsync());
            Assert.Empty(announced);

            resources.Release.SetResult();
            Assert.True(await archive.WaitAsync(timeout));
            Assert.Equal(["child", "root"], announced);
            Assert.Equal(["root"], await ListArchivedAsync());

            await service.DeleteThreadPermanentlyAsync("root").WaitAsync(timeout);
            Assert.Empty(await ListArchivedAsync());
            Assert.False(store.ThreadExists("root"));
            Assert.False(store.ThreadExists("child"));
        }
        finally
        {
            resources.Release.TrySetResult();
        }

        async Task<string[]> ListArchivedAsync() =>
            (await service.ListThreadsAsync(new ThreadListQuery
            {
                Identity = new SessionIdentity { UserId = "user", ChannelName = "test", WorkspacePath = _workspace },
                Scope = ThreadDiscoveryScope.Workspace,
                IncludeArchived = true
            })).Items.Where(thread => thread.Status == ThreadStatus.Archived).Select(thread => thread.Id).ToArray();
    }

    [Theory]
    [InlineData("root")]
    [InlineData("child")]
    public async Task RootCleanupFailure_LeavesPreparedChildActiveAndAllowsRetry(string loadedId)
    {
        await SeedAsync("root", 1);
        await SeedAsync("child", 1, parentId: "root");
        await SeedAsync("closed", 1, parentId: "root", closed: true);
        var timeout = TimeSpan.FromSeconds(10);
        var resources = new ThreadResources();
        var failRootCleanup = true;
        var terminals = new StubBackgroundTerminalService
        {
            CleanHandler = (id, _) => id == "root" && failRootCleanup
                ? Task.FromException<IReadOnlyList<BackgroundTerminalSnapshot>>(new InvalidOperationException("Root terminal cleanup failed."))
                : Task.FromResult<IReadOnlyList<BackgroundTerminalSnapshot>>([])
        };
        var chat = new RecordingChatClient();
        await using var store = new ThreadStore(CraftPath);
        await using var factory = CreateFactory(chat, resources);
        await using var service = CreateService(factory, chat, store, terminals);
        var loaded = await service.GetThreadAsync(loadedId);
        await service.ArchiveSubAgentTreeForCloseAsync("closed").WaitAsync(timeout);
        resources.Released.Clear();
        var announced = new List<string>();
        service.ThreadStatusChangedForBroadcast = (id, _, status) =>
        {
            if (status == ThreadStatus.Archived)
                announced.Add(id);
        };

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.ArchiveThreadAsync("root").WaitAsync(timeout));

        Assert.Empty(announced);
        Assert.Equal(["child"], resources.Released);
        Assert.Equal(ThreadStatus.Active, loaded.Status);
        Assert.Equal(ThreadStatus.Active, (await store.ReadThreadSnapshotAsync("root")).Thread.Status);
        Assert.Equal(ThreadStatus.Active, (await store.ReadThreadSnapshotAsync("child")).Thread.Status);
        Assert.Equal(ThreadStatus.Archived, (await store.ReadThreadSnapshotAsync("closed")).Thread.Status);

        await service.GetThreadAsync("child").WaitAsync(timeout);
        var followUp = service.SubmitInputAsync("child", [new TextContent("follow-up")]).ToListAsync().AsTask();
        Assert.Contains(await followUp.WaitAsync(timeout), e => e.EventType == SessionEventType.TurnCompleted);

        failRootCleanup = false;
        Assert.True(await service.ArchiveThreadAsync("root").WaitAsync(timeout));
        Assert.Equal(["child", "root"], announced);
    }

    [Fact]
    public async Task CancellationAfterChildCommit_DoesNotInterruptSubtreeArchive()
    {
        await SeedAsync("root", 1);
        await SeedAsync("child", 1, parentId: "root");
        var chat = new RecordingChatClient();
        await using var store = new ThreadStore(CraftPath);
        await using var factory = CreateFactory(chat, new ThreadResources());
        await using var service = CreateService(factory, chat, store);
        using var caller = new CancellationTokenSource();
        var archived = new List<string>();
        service.ThreadStatusChangedForBroadcast = (id, _, status) =>
        {
            if (status != ThreadStatus.Archived)
                return;
            archived.Add(id);
            if (id == "child")
                caller.Cancel();
        };

        Assert.True(await service.ArchiveThreadAsync("root", caller.Token).WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.True(caller.IsCancellationRequested);
        Assert.Equal(["child", "root"], archived);
        Assert.Equal(ThreadStatus.Archived, (await store.ReadThreadSnapshotAsync("root")).Thread.Status);
        Assert.Equal(ThreadStatus.Archived, (await store.ReadThreadSnapshotAsync("child")).Thread.Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TerminalStopCancellation_LeavesThreadActiveAndDistinguishesTimeout(bool cancelCaller)
    {
        await SeedAsync("root", 1);
        var entered = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource<IReadOnlyList<BackgroundTerminalSnapshot>>(TaskCreationOptions.RunContinuationsAsynchronously);
        var terminals = new StubBackgroundTerminalService
        {
            CleanHandler = (_, ct) =>
            {
                entered.SetResult(ct);
                return release.Task;
            }
        };
        var chat = new RecordingChatClient();
        await using var store = new ThreadStore(CraftPath);
        await using var factory = CreateFactory(chat, new ThreadResources());
        await using var service = CreateService(factory, chat, store, terminals);

        using var caller = new CancellationTokenSource();
        try
        {
            var archive = service.ArchiveThreadAsync("root", caller.Token);
            var cleanupToken = await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            using var watchdog = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            if (cancelCaller)
            {
                caller.Cancel();
                var cancelled = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => archive.WaitAsync(watchdog.Token));
                Assert.Equal(caller.Token, cancelled.CancellationToken);
            }
            else
            {
                await Assert.ThrowsAsync<TimeoutException>(() => archive.WaitAsync(watchdog.Token));
            }

            Assert.True(cleanupToken.IsCancellationRequested);
            Assert.Equal(ThreadStatus.Active, (await service.ReadThreadSnapshotAsync("root")).Thread.Status);
        }
        finally
        {
            release.TrySetResult([]);
        }
    }
}
