using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class TurnComparisonTests
{
    [Fact]
    public async Task SavingUnchangedTurn_DoesNotAllocateAFullJsonString()
    {
        var text = new string('x', 512 * 1024);
        var thread = CreateThread(text);
        var directory = Directory.CreateTempSubdirectory();
        var store = new ThreadRolloutStore(directory.FullName);
        try
        {
            await store.SaveThreadAsync(thread, previous: null);
            var previous = await store.LoadThreadAsync(thread.Id);
            Assert.Empty((await store.SaveThreadAsync(thread, previous)).Records);

            var before = GC.GetAllocatedBytesForCurrentThread();
            var save = store.SaveThreadAsync(thread, previous);
            var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

            Assert.Empty((await save).Records);
            Assert.True(allocated < text.Length * sizeof(char), $"Allocated {allocated} bytes");
        }
        finally
        {
            await store.CloseThreadAsync(thread.Id);
            directory.Delete(recursive: true);
        }
    }

    [Theory]
    [InlineData("tail", "tall")]
    [InlineData("tail", "")]
    [InlineData("", "tail")]
    public async Task SavingChangedTurn_ReplaysEditsAfterLargeEscapedPrefix(string before, string after)
    {
        var prefix = new string('a', 2047) + "\U0001F680\r\n\"\\" + new string('b', 96 * 1024);
        var thread = CreateThread(prefix + before);
        var directory = Directory.CreateTempSubdirectory();
        var store = new ThreadRolloutStore(directory.FullName);
        try
        {
            await store.SaveThreadAsync(thread, previous: null);
            var previous = await store.LoadThreadAsync(thread.Id);
            thread.Turns[0].Items[0].Payload = new AgentMessagePayload { Text = prefix + after };

            var saved = await store.SaveThreadAsync(thread, previous);

            Assert.Equal(RolloutKinds.ItemAppended, Assert.Single(saved.Records).Kind);
            var replayed = await store.LoadThreadAsync(thread.Id);
            Assert.Equal(prefix + after, Assert.Single(Assert.Single(replayed!.Turns).Items).AsAgentMessage!.Text);
        }
        finally
        {
            await store.CloseThreadAsync(thread.Id);
            directory.Delete(recursive: true);
        }
    }

    private static SessionThread CreateThread(string text)
    {
        var thread = new SessionThread { Id = "thread_comparison", Status = ThreadStatus.Active };
        var turn = new SessionTurn { Id = "turn_001", ThreadId = thread.Id, Status = TurnStatus.Running };
        turn.AddItem(new SessionItem
        {
            Id = "item_001", TurnId = turn.Id, Type = ItemType.AgentMessage, Status = ItemStatus.Completed,
            Payload = new AgentMessagePayload { Text = text }
        });
        thread.Turns.Add(turn);
        return thread;
    }
}
