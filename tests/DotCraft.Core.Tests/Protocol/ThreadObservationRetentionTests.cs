using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ThreadObservationRetentionTests
{
    [Fact]
    public async Task Subscription_ReleasesInitialSnapshotAndStillRefreshesInOrder()
    {
        var thread = new SessionThread { Id = "thread" };
        var broker = new ThreadEventBroker(thread.Id);
        broker.Initialize(thread, 1);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var subscription = Subscribe(broker, thread, timeout.Token, out var initial);
        GC.Collect();
        Assert.False(initial.IsAlive);

        var turn = new SessionTurn { Id = "turn", ThreadId = thread.Id, Status = TurnStatus.Running };
        broker.PublishTurnStarted(turn);
        var refresh = subscription.RefreshAsync(ThreadObservationView.Full, [], snapshot =>
        {
            Assert.Equal(TurnStatus.Running, snapshot.Turn!.Status);
            return Task.CompletedTask;
        }, timeout.Token);
        turn.Status = TurnStatus.Completed;
        broker.PublishTurnCompleted(turn);

        await using var events = subscription.Events.GetAsyncEnumerator(timeout.Token);
        Assert.True(await events.MoveNextAsync());
        Assert.Equal(SessionEventType.TurnStarted, events.Current.EventType);
        Assert.False(refresh.IsCompleted);
        Assert.True(await events.MoveNextAsync());
        Assert.Equal(SessionEventType.TurnCompleted, events.Current.EventType);
        await refresh;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static ThreadObservationSubscription Subscribe(
        ThreadEventBroker broker, SessionThread thread, CancellationToken ct, out WeakReference initial)
    {
        var observation = broker.Observe(thread, null, ThreadObservationView.Full, [], ct);
        initial = new WeakReference(observation.Snapshot);
        return observation.Subscription;
    }

    [Fact]
    public async Task CompletedHead_IsolatesToolDataFromTheDeliveredEvent()
    {
        var turn = new SessionTurn { Id = "turn", ThreadId = "thread", Status = TurnStatus.Running };
        var thread = new SessionThread { Id = turn.ThreadId, Turns = [turn] };
        var broker = new ThreadEventBroker(thread.Id);
        broker.Initialize(thread, 1);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await using var events = broker.SubscribeAsync(timeout.Token).GetAsyncEnumerator();

        turn.AddItem(Item("result", ItemType.ToolResult, new ToolResultPayload
        {
            StructuredContent = new JsonObject { ["value"] = "original" }
        }));
        turn.Status = TurnStatus.Completed;
        broker.CreateTurnChannel(turn.Id).EmitTurnCompleted(turn);

        Assert.True(await events.MoveNextAsync());
        Assert.Equal(SessionEventType.TurnCompleted, events.Current.EventType);
        var delivered = Assert.Single(events.Current.TurnPayload!.Items).AsToolResult!;
        delivered.StructuredContent!["value"] = "redacted";

        using var next = broker.Observe(thread, null, ThreadObservationView.Full, []);
        var observed = Assert.Single(next.Snapshot.Turn!.Items).AsToolResult!;
        Assert.Equal("original", observed.StructuredContent!["value"]!.GetValue<string>());
    }

    [Fact]
    public void CompletedHead_PreservesMergedTextDiffPlanAndLateReplacements()
    {
        var turn = new SessionTurn { Id = "turn", ThreadId = "thread", Status = TurnStatus.Running };
        var thread = new SessionThread
        {
            Id = turn.ThreadId, Configuration = new ThreadConfiguration { Mode = "plan" }, Turns = [turn]
        };
        var broker = new ThreadEventBroker(thread.Id);
        broker.Initialize(thread, 1);
        var channel = broker.CreateTurnChannel(turn.Id);
        var answer = Item("answer", ItemType.AgentMessage, new AgentMessagePayload());
        answer.Status = ItemStatus.Streaming;
        channel.EmitItemStarted(answer);
        channel.EmitItemDelta(answer, new AgentMessageDelta { TextDelta = "published" });
        channel.EmitTurnDiffUpdated("diff");

        answer.Status = ItemStatus.Completed;
        var result = Item("result", ItemType.ToolResult, new ToolResultPayload
        {
            CallId = "plan", Success = true, StructuredContent = new JsonObject { ["value"] = 1 }
        });
        var call = Item("call", ItemType.ToolCall, new ToolCallPayload { CallId = "plan", ToolName = "CreatePlan" });
        turn.Items = [answer, call, result];
        turn.Status = TurnStatus.Completed;
        channel.EmitTurnCompleted(turn);

        using var first = broker.Observe(thread, null, ThreadObservationView.Full, []);
        Assert.Equal(turn.Id, first.Snapshot.PlanTurnId);
        Assert.Equal("diff", first.Snapshot.Diff);
        Assert.Equal("published", first.Snapshot.Turn!.Items[0].AsAgentMessage!.Text);
        first.Snapshot.Turn.Items[2].AsToolResult!.StructuredContent!["value"] = 2;
        Assert.Equal(1, result.AsToolResult!.StructuredContent!["value"]!.GetValue<int>());

        result.Payload = new ToolResultPayload { CallId = "plan", Success = false };
        using var before = broker.Observe(thread, null, ThreadObservationView.Metadata, []);
        Assert.Equal(turn.Id, before.Snapshot.PlanTurnId);
        channel.EmitItemCompleted(result);
        using var latest = broker.Observe(thread, null, ThreadObservationView.Full, []);
        Assert.Null(latest.Snapshot.PlanTurnId);
        Assert.Equal(3, latest.Snapshot.ItemCount);
        Assert.False(latest.Snapshot.Turn!.Items[2].AsToolResult!.Success);
        Assert.True(first.Snapshot.Turn.Items[2].AsToolResult!.Success);
    }

    [Theory]
    [InlineData(false, TurnStatus.Completed)]
    [InlineData(true, TurnStatus.Completed)]
    [InlineData(false, TurnStatus.Failed)]
    public void TerminalHead_ContinuesUnfinishedCommands(bool ephemeral, TurnStatus status)
    {
        var turn = new SessionTurn { Id = "turn", ThreadId = "thread", Status = TurnStatus.Running };
        var thread = new SessionThread { Id = turn.ThreadId, Ephemeral = ephemeral, Turns = [turn] };
        var broker = new ThreadEventBroker(thread.Id);
        broker.Initialize(thread, 1);
        var channel = broker.CreateTurnChannel(turn.Id);
        var command = Item("command", ItemType.CommandExecution, new CommandExecutionPayload());
        command.Status = ItemStatus.Streaming;
        turn.Items.Add(command);
        channel.EmitItemStarted(command);
        channel.EmitItemDelta(command, new CommandExecutionOutputDelta { TextDelta = "before" });
        turn.Status = status;
        if (status == TurnStatus.Completed)
            channel.EmitTurnCompleted(turn);
        else
            channel.EmitTurnFailed(turn, "failed");

        using var first = broker.Observe(thread, null, ThreadObservationView.Metadata, []);
        channel.EmitItemDelta(command, new CommandExecutionOutputDelta { TextDelta = " after" });
        channel.EmitItemCompleted(command);
        using var latest = broker.Observe(thread, null, ThreadObservationView.Full, []);
        Assert.Equal("before", Assert.Single(first.Snapshot.ActiveItems).AsCommandExecution!.AggregatedOutput);
        Assert.Empty(latest.Snapshot.ActiveItems);
        Assert.Equal("before after", Assert.Single(latest.Snapshot.Turn!.Items).AsCommandExecution!.AggregatedOutput);
    }

    private static SessionItem Item(string id, ItemType type, object payload) => new()
    {
        Id = id, TurnId = "turn", Type = type, Status = ItemStatus.Completed, Payload = payload
    };
}
