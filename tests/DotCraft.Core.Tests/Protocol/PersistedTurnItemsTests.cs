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
        tracker.Reset(tracker.Capture(turn));

        call.AsDynamicToolCall!.Arguments!["value"] = 2;
        var pending = tracker.FindChanged(tracker.Capture(turn))!;
        Assert.Equal(2, Assert.Single(pending).Item.AsDynamicToolCall!.Arguments!["value"]!.GetValue<int>());

        call.Status = ItemStatus.Completed;
        call.Payload = call.AsDynamicToolCall with { Status = "completed", Success = true };
        var result = new SessionItem
        {
            Id = "result", Type = ItemType.ToolResult, Status = ItemStatus.Completed,
            Payload = new ToolResultPayload { Result = new string('x', 90_000) }
        };
        turn.Items.Add(result);
        tracker.MarkPersisted(pending);

        var changed = tracker.FindChanged(tracker.Capture(turn))!;
        Assert.Equal(["call", "result"], changed.Select(entry => entry.Item.Id));
        Assert.Equal(ItemStatus.Completed, changed[0].Item.Status);
        var retry = tracker.FindChanged(tracker.Capture(turn))!;
        Assert.Equal(["call", "result"], retry.Select(entry => entry.Item.Id));
        tracker.MarkPersisted(retry);
        Assert.Empty(tracker.FindChanged(tracker.Capture(turn))!);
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
        tracker.Reset(tracker.Capture(turn));

        item.Payload = item.AsAgentMessage! with { Phase = "final_answer" };
        var replacement = tracker.FindChanged(tracker.Capture(turn))!;
        Assert.Equal("final_answer", Assert.Single(replacement).Item.AsAgentMessage!.Phase);
        tracker.MarkPersisted(replacement);

        item.CompletedAt = DateTimeOffset.UnixEpoch.ToOffset(TimeSpan.FromHours(2));
        var metadata = tracker.FindChanged(tracker.Capture(turn))!;
        Assert.Equal(TimeSpan.FromHours(2), Assert.Single(metadata).Item.CompletedAt!.Value.Offset);
        tracker.Reset(tracker.Capture(turn));
        Assert.Empty(tracker.FindChanged(tracker.Capture(turn))!);
    }
}
