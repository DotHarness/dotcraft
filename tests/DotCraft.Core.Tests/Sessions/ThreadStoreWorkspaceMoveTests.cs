using DotCraft.Sessions;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions;

public sealed class ThreadStoreWorkspaceMoveTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "dotcraft-workspace-move-tests",
        Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task Threads_follow_a_renamed_workspace()
    {
        var original = Path.Combine(_root, "before");
        var renamed = Path.Combine(_root, "after");
        var now = DateTimeOffset.UtcNow;
        await using (var store = new ThreadStore(Path.Combine(original, ".craft")))
        {
            await store.SaveThreadAsync(new SessionThread
            {
                Id = "thread_moved",
                WorkspacePath = original,
                OriginChannel = "test",
                Status = ThreadStatus.Active,
                HistoryMode = HistoryMode.Server,
                CreatedAt = now,
                LastActiveAt = now
            });
            await store.LoadIndexAsync();
        }
        SqliteConnection.ClearAllPools();

        Directory.Move(original, renamed);

        await using var movedStore = new ThreadStore(Path.Combine(renamed, ".craft"));
        var summary = Assert.Single(await movedStore.LoadIndexAsync());
        Assert.Equal(Path.GetFullPath(renamed), summary.WorkspacePath);
        var thread = await movedStore.LoadThreadAsync("thread_moved");
        Assert.Equal(Path.GetFullPath(renamed), thread!.WorkspacePath);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Model_images_survive_orphan_cleanup_after_workspace_move(bool checkpoint)
    {
        var original = Path.Combine(_root, "before");
        var renamed = Path.Combine(_root, "after");
        var thread = new SessionThread
        {
            Id = "thread_moved",
            WorkspacePath = original,
            OriginChannel = "test",
            HistoryMode = HistoryMode.Server,
            Turns = [new SessionTurn { Id = "turn_001", ThreadId = "thread_moved", Status = TurnStatus.Completed }]
        };
        byte[] bytes = [1, 2, 3, 4];
        var output = new ChatMessage(ChatRole.Tool,
            [new FunctionResultContent("capture", new List<AIContent> { new DataContent(bytes, "image/png") })]);
        await using (var store = new ThreadStore(Path.Combine(original, ".craft")))
        {
            await store.SaveThreadAsync(thread);
            if (checkpoint)
                await store.AppendCompactionCheckpointAsync(thread.Id, "turn_001", [output], "manual", "partial", 100, 10);
            else
                await store.AppendModelHistoryAsync(thread.Id, [output], "turn_001");
        }
        SqliteConnection.ClearAllPools();
        Directory.Move(original, renamed);

        var blob = Assert.Single(Directory.GetFiles(renamed, "*.blob", SearchOption.AllDirectories));
        var orphan = Path.Combine(renamed, ".craft", "attachments", "unused.png");
        await File.WriteAllBytesAsync(orphan, bytes);
        var aged = DateTime.UtcNow.AddDays(-2);
        File.SetLastWriteTimeUtc(blob, aged);
        File.SetLastWriteTimeUtc(orphan, aged);

        await using var moved = new ThreadStore(Path.Combine(renamed, ".craft"));
        await moved.LoadIndexAsync();
        Assert.False(File.Exists(orphan));
        Assert.True(File.Exists(blob));
        var restored = await moved.LoadThreadAsync(thread.Id);
        var message = Assert.Single(await moved.LoadModelHistoryAsync(restored!));
        var result = Assert.IsType<FunctionResultContent>(Assert.Single(message.Contents));
        var image = Assert.Single(Assert.IsAssignableFrom<IEnumerable<AIContent>>(result.Result));
        Assert.Equal(bytes, Assert.IsType<DataContent>(image).Data.ToArray());

        moved.DeleteThread(thread.Id);
        Assert.False(File.Exists(blob));
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }
}
