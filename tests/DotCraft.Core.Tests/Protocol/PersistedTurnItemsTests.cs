using System.Text.Json.Nodes;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class PersistedTurnItemsTests
{
    [Fact]
    public void SavingOneSnapshotDoesNotAcknowledgeLaterChangesOrFailedWrites()
    {
        var call = new SessionItem
        {
            Id = "call", Type = ItemType.DynamicToolCall, Status = ItemStatus.Started,
            Payload = new DynamicToolCallPayload { Arguments = new JsonObject { ["value"] = 1 } }
        };
        var turn = new SessionTurn { Items = [call] };
        var tracker = new PersistedTurnItems();
        tracker.Acknowledge(tracker.Capture(turn));

        call.AsDynamicToolCall!.Arguments!["value"] = 2;
        var pending = tracker.Capture(turn);
        Assert.Equal(2, Assert.Single(pending.Items).Item.AsDynamicToolCall!.Arguments!["value"]!.GetValue<int>());

        call.Status = ItemStatus.Completed;
        call.Payload = call.AsDynamicToolCall with { Status = "completed", Success = true };
        var result = new SessionItem
        {
            Id = "result", Type = ItemType.ToolResult, Status = ItemStatus.Completed,
            Payload = new ToolResultPayload { Result = new string('x', 90_000) }
        };
        turn.Items.Add(result);
        tracker.Acknowledge(pending);

        var changed = tracker.Capture(turn);
        Assert.Equal(["call", "result"], changed.Items.Select(entry => entry.Item.Id));
        Assert.Equal(ItemStatus.Completed, changed.Items[0].Item.Status);
        var retry = tracker.Capture(turn);
        Assert.Equal(["call", "result"], retry.Items.Select(entry => entry.Item.Id));
        tracker.Acknowledge(retry);
        Assert.Empty(tracker.Capture(turn).Items);
    }

    [Fact]
    public void CompletedItemsStillDetectReplacementsAndMetadataChanges()
    {
        var item = new SessionItem
        {
            Id = "answer", Type = ItemType.AgentMessage, Status = ItemStatus.Completed,
            CompletedAt = DateTimeOffset.UnixEpoch, Payload = new AgentMessagePayload { Text = "answer" }
        };
        var turn = new SessionTurn { Items = [item] };
        var tracker = new PersistedTurnItems();
        tracker.Acknowledge(tracker.Capture(turn));

        item.Payload = item.AsAgentMessage! with { Phase = "final_answer" };
        var replacement = tracker.Capture(turn);
        Assert.Equal("final_answer", Assert.Single(replacement.Items).Item.AsAgentMessage!.Phase);
        tracker.Acknowledge(replacement);

        item.CompletedAt = DateTimeOffset.UnixEpoch.ToOffset(TimeSpan.FromHours(2));
        var metadata = tracker.Capture(turn);
        Assert.Equal(TimeSpan.FromHours(2), Assert.Single(metadata.Items).Item.CompletedAt!.Value.Offset);
        tracker.Acknowledge(tracker.Capture(turn));
        Assert.Empty(tracker.Capture(turn).Items);
    }

    [Fact]
    public void InFlightCompletionAndRemovedPreviewCannotAdvanceTheWrongBaseline()
    {
        var preview = new SessionItem { Id = "preview", Status = ItemStatus.Streaming, Type = ItemType.ToolCall };
        var answer = new SessionItem { Id = "answer", Status = ItemStatus.Completed, Type = ItemType.AgentMessage };
        var turn = new SessionTurn { Items = [preview, answer] };
        var tracker = new PersistedTurnItems();
        var first = tracker.Capture(turn);
        answer.Payload = new AgentMessagePayload { Text = "new" };
        tracker.Acknowledge(first);

        var pending = tracker.Capture(turn);
        Assert.Equal("new", Assert.Single(pending.Items).Item.AsAgentMessage!.Text);
        answer.Payload = new AgentMessagePayload { Text = "newer" };
        tracker.Acknowledge(pending);
        var next = tracker.Capture(turn);
        Assert.Equal("newer", Assert.Single(next.Items).Item.AsAgentMessage!.Text);
        turn.RemoveItem(preview);
        turn.AddItem(new SessionItem { Id = "other", Status = ItemStatus.Completed });
        tracker.Acknowledge(next);

        var replacement = tracker.Capture(turn);
        Assert.True(replacement.Replace);
        Assert.Equal(["answer", "other"], replacement.Items.Select(c => c.Item.Id));
        tracker.Acknowledge(replacement);
        Assert.Empty(tracker.Capture(turn).Items);
    }
}
