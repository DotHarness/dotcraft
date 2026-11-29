using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceArchiveTests
{
    [Fact]
    public async Task ColdUnarchive_RestoresOpenSubtreeWithoutLoadingHistory()
    {
        await SeedAsync("root", 64);
        await SeedAsync("child", 12, parentId: "root");
        await SeedAsync("nested", 4, parentId: "child");
        await SeedAsync("closed", 4, parentId: "child", closed: true);
        var ids = new[] { "root", "child", "nested" };
        await using var store = new ThreadStore(CraftPath);
        var chat = new RecordingChatClient();
        await using var factory = CreateFactory(chat, new ThreadResources());
        await using var service = CreateService(factory, chat, store);
        await service.ArchiveThreadAsync("root");
        var archivedActivity = (await service.ReadThreadSnapshotAsync("root")).Thread.LastActiveAt;

        await Assert.ThrowsAsync<InvalidOperationException>(() => service.UnarchiveThreadAsync("child"));
        Assert.True(await service.UnarchiveThreadAsync("root"));
        AssertNoHydration(service, store, [.. ids, "closed"]);

        var listing = (await store.LoadIndexAsync()).ToDictionary(thread => thread.Id);
        Assert.All(ids, id => Assert.Equal(ThreadStatus.Active, listing[id].Status));
        Assert.Equal(ThreadStatus.Archived, listing["closed"].Status);
        Assert.True(listing["root"].LastActiveAt > archivedActivity);
        Assert.Equal(64, listing["root"].TurnCount);
        var page = await service.ListThreadTurnsAsync("root", null, 1, ThreadHistorySortDirection.Ascending);
        Assert.Equal("turn_001", Assert.Single(page.Data).Id);

        var resumed = await service.ResumeThreadAsync("root");
        Assert.Same(resumed, service.TryGetLoadedThread("root"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ColdUnarchive_CompletesInterruptedMove(bool listBeforeRetry)
    {
        const string id = "interrupted";
        await SeedAsync(id, 2);
        var chat = new RecordingChatClient();
        await using var factory = CreateFactory(chat, new ThreadResources());
        await using (var seed = new ThreadStore(CraftPath))
        await using (var setup = CreateService(factory, chat, seed))
            Assert.True(await setup.ArchiveThreadAsync(id));

        File.Move(ArchivedPath(id), ActivePath(id));

        await using var store = new ThreadStore(CraftPath);
        await using var service = CreateService(factory, chat, store);
        if (listBeforeRetry)
            Assert.Equal(ThreadStatus.Archived, Assert.Single(await store.LoadIndexAsync()).Status);

        Assert.True(await service.UnarchiveThreadAsync(id));
        Assert.False(await service.UnarchiveThreadAsync(id));
        AssertNoHydration(service, store, id);

        Assert.Equal(ThreadStatus.Active, Assert.Single(await store.LoadIndexAsync()).Status);
        Assert.Equal(ThreadStatus.Active, (await service.ResumeThreadAsync(id)).Status);
    }

    [Fact]
    public async Task FailedUnarchiveWrite_KeepsHistoryArchivedAndAllowsRetry()
    {
        const string id = "retry";
        await SeedAsync(id, 1);
        var chat = new RecordingChatClient();
        await using var factory = CreateFactory(chat, new ThreadResources());
        await using (var seed = new ThreadStore(CraftPath))
        await using (var setupService = CreateService(factory, chat, seed))
            Assert.True(await setupService.ArchiveThreadAsync(id));

        var original = await File.ReadAllBytesAsync(ArchivedPath(id));
        var writer = new OrderedRolloutWriter(async (path, _, _) =>
        {
            await File.AppendAllTextAsync(path, "{");
            throw new UnauthorizedAccessException("Restore write failed.");
        });
        var notifications = new List<ThreadStatus>();
        await using (var failedStore = new ThreadStore(CraftPath, null, null, writer))
        await using (var failedService = CreateService(factory, chat, failedStore))
        {
            failedService.ThreadStatusChangedForBroadcast = (_, _, status) => notifications.Add(status);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => failedService.UnarchiveThreadAsync(id));

            AssertNoHydration(failedService, failedStore, id);
            Assert.Empty(notifications);
            Assert.Equal(original, await File.ReadAllBytesAsync(ArchivedPath(id)));
            Assert.False(File.Exists(ActivePath(id)));
            Assert.Equal(ThreadStatus.Archived, (await failedService.ReadThreadSnapshotAsync(id)).Thread.Status);
        }

        await using var store = new ThreadStore(CraftPath);
        await using var service = CreateService(factory, chat, store);
        service.ThreadStatusChangedForBroadcast = (_, _, status) => notifications.Add(status);

        Assert.True(await service.UnarchiveThreadAsync(id));
        Assert.Equal([ThreadStatus.Active], notifications);
        AssertNoHydration(service, store, id);
        Assert.True(File.Exists(ActivePath(id)));
    }
}
