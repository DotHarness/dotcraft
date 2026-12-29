using DotCraft.Persistence;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class ThreadHistoryProjectionTests
{
    [Fact]
    public async Task ModelImageBlob_WriteFailureKeepsInlineToolOutput()
    {
        var thread = CreateThread(1, 1);
        await _store.SaveThreadAsync(thread);
        var attachments = Directory.CreateDirectory(Path.Combine(_root, "attachments"));
        await File.WriteAllTextAsync(Path.Combine(attachments.FullName, "blobs"), "blocks directory creation");
        byte[] bytes = [1, 2, 3, 4];
        await _store.AppendModelHistoryAsync(thread.Id, [ToolImage(bytes)], thread.Turns[0].Id);
        await _store.FlushAndCloseAsync();

        var path = new ThreadRolloutStore(_root).ResolveExistingPath(thread.Id)!;
        Assert.Contains(Convert.ToBase64String(bytes), await File.ReadAllTextAsync(path));
        var replay = await new SessionModelHistoryReader().ReplayAsync(path, thread.Turns);
        Assert.Equal(bytes, ReadToolImage(Assert.Single(replay.Messages)));
    }

    [Fact]
    public async Task ModelImageBlob_RebuildKeepsCheckpointAndTailUntilOwningTurnRollsBack()
    {
        var thread = CreateThread(2, 1);
        await _store.SaveThreadAsync(thread);
        byte[] first = [1, 2, 3];
        byte[] summary = [4, 5, 6];
        byte[] tail = [7, 8, 9];
        await _store.AppendModelHistoryAsync(thread.Id, [ToolImage(first)], thread.Turns[0].Id);
        await _store.CommitTurnAsync(new TurnPersistenceCommit(thread, thread.Turns[1],
            [ToolImage(tail)], new TurnCompactionHistory("auto", "partial", 100, 10, [ToolImage(summary)])));
        await _store.FlushAndCloseAsync();

        using (var connection = new WorkspaceStateDatabase(_root).OpenConnection())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "DELETE FROM thread_attachments; DELETE FROM thread_history_projection_state";
            command.ExecuteNonQuery();
        }
        await using var cold = new ThreadStore(_root);
        await cold.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Ascending);
        await SweepBlobsAsync();
        Assert.Equal(3, Directory.GetFiles(_root, "*.blob", SearchOption.AllDirectories).Length);
        var current = await cold.LoadModelHistoryAsync(thread);
        Assert.Collection(current, m => Assert.Equal(summary, ReadToolImage(m)), m => Assert.Equal(tail, ReadToolImage(m)));

        thread.Turns.RemoveAt(1);
        await cold.RollbackThreadAsync(thread, 1);
        await SweepBlobsAsync();
        Assert.Single(Directory.GetFiles(_root, "*.blob", SearchOption.AllDirectories));
        Assert.Equal(first, ReadToolImage(Assert.Single(await cold.LoadModelHistoryAsync(thread))));

        async Task SweepBlobsAsync()
        {
            foreach (var path in Directory.EnumerateFiles(_root, "*.blob", SearchOption.AllDirectories))
                File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-2));
            await using var reopened = new ThreadStore(_root);
            await reopened.LoadIndexAsync();
        }
    }

    [Fact]
    public async Task ModelImageBlob_MissingImageFallsBackToVisibleTurn()
    {
        var thread = CreateThread(1, 1);
        await _store.SaveThreadAsync(thread);
        await _store.AppendModelHistoryAsync(thread.Id, [ToolImage([1, 2, 3])], thread.Turns[0].Id);
        await _store.FlushAndCloseAsync();
        File.Delete(Assert.Single(Directory.GetFiles(_root, "*.blob", SearchOption.AllDirectories)));

        var path = new ThreadRolloutStore(_root).ResolveExistingPath(thread.Id)!;
        var replay = await new SessionModelHistoryReader().ReplayAsync(path, thread.Turns);
        Assert.Contains(thread.Turns[0].Id, replay.FallbackTurnIds!);
        Assert.Equal("User 1", Assert.Single(replay.Messages).Text);
    }

    private static ChatMessage ToolImage(byte[] bytes) => new(ChatRole.Tool,
        [new FunctionResultContent("screenshot", new List<AIContent> { new DataContent(bytes, "image/png") })]);

    private static byte[] ReadToolImage(ChatMessage message)
    {
        var result = Assert.IsType<FunctionResultContent>(Assert.Single(message.Contents));
        var contents = Assert.IsAssignableFrom<IEnumerable<AIContent>>(result.Result);
        return Assert.IsType<DataContent>(Assert.Single(contents)).Data.ToArray();
    }
}
