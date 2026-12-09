using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceTurnAdmissionTests
{
    private static readonly TurnOrigin AgentBrief = new()
    {
        Trigger = "agentSendMessage",
        ParentThreadId = "thread_parent",
        ParentTurnId = "turn_004",
        RootThreadId = "thread_root",
        RootTurnId = "turn_001"
    };

    [Fact]
    public async Task TurnOrigin_DefaultsToTheUserOrTheInputTriggerAndKeepsWhatTheClientSent()
    {
        await using var h = new AdmissionHarness();
        var thread = await h.CreateThreadAsync();

        var typed = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("typed")]);
        await DrainAsync(typed.Events!);
        Assert.Equal(new TurnOrigin { Trigger = "user", RootThreadId = thread.Id, RootTurnId = typed.Turn.Id }, typed.Turn.Origin);

        TurnInputAdmission automated;
        using (TurnTriggerScope.Set(new TurnTriggerInfo { Kind = "automation" }))
            automated = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("scheduled")]);
        await DrainAsync(automated.Events!);
        Assert.Equal("automation", automated.Turn.Origin!.Trigger);

        var briefed = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("brief")],
            inputSnapshot: new() { Origin = AgentBrief });
        await DrainAsync(briefed.Events!);
        Assert.Equal(AgentBrief, briefed.Turn.Origin);

        var childOfRoot = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("child")],
            inputSnapshot: new() { Origin = new() { ParentThreadId = "thread_parent", ParentTurnId = "turn_001" } });
        await DrainAsync(childOfRoot.Events!);
        Assert.Equal(
            new TurnOrigin { Trigger = "user", ParentThreadId = "thread_parent", ParentTurnId = "turn_001", RootThreadId = "thread_parent", RootTurnId = "turn_001" },
            childOfRoot.Turn.Origin);

        var saved = (await h.Store.LoadThreadAsync(thread.Id))!;
        Assert.Equal(
            [typed.Turn.Origin, automated.Turn.Origin, briefed.Turn.Origin, childOfRoot.Turn.Origin],
            saved.Turns.Select(turn => turn.Origin));
    }

    [Fact]
    public async Task TurnOrigin_NamesTheHelperThatWroteTheTurnsPrompt()
    {
        await using var h = new AdmissionHarness();
        var helper = await h.Service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = CommitMessageSuggestConstants.ChannelName, UserId = "user", WorkspacePath = h.Root
        });

        var generated = await h.Service.StartOrSteerTurnAsync(helper.Id, [new TextContent("summarize the change")]);
        await DrainAsync(generated.Events!);

        Assert.Equal("commitMessage", generated.Turn.Origin!.Trigger);
    }

    [Fact]
    public async Task TurnOrigin_TravelsWithQueuedInput()
    {
        await using var h = new AdmissionHarness(blockRequests: true);
        var thread = await h.CreateThreadAsync();
        var first = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("first")]);
        var drain = DrainAsync(first.Events!);
        await h.Provider.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        try
        {
            var followup = await h.Service.StartOrEnqueueTurnAsync(thread.Id, [new TextContent("follow up")],
                inputSnapshot: new() { Origin = AgentBrief });
            Assert.Equal(AgentBrief, followup.QueuedInput!.Origin);
        }
        finally { h.Provider.Release.TrySetResult(); }
        await drain.WaitAsync(TimeSpan.FromSeconds(10));
        await h.Service.TryStartNextQueuedTurnAsync(thread.Id);
        SessionTurn? queuedTurn = null;
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (queuedTurn?.Status != TurnStatus.Completed && DateTime.UtcNow < deadline)
        {
            await Task.Delay(20);
            queuedTurn = thread.Turns.FirstOrDefault(turn => turn.Id != first.Turn.Id);
        }

        Assert.Equal(AgentBrief, queuedTurn!.Origin);
        var saved = (await h.Store.LoadThreadAsync(thread.Id))!;
        Assert.Equal(AgentBrief, saved.Turns.Single(turn => turn.Id == queuedTurn.Id).Origin);
    }

    [Fact]
    public async Task TurnOrigin_IsNotChangedByGuidance()
    {
        await using var h = new AdmissionHarness(blockRequests: true);
        var thread = await h.CreateThreadAsync();
        var first = await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("first")]);
        var drain = DrainAsync(first.Events!);
        await h.Provider.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        try
        {
            await h.Service.StartOrSteerTurnAsync(thread.Id, [new TextContent("guidance")],
                inputSnapshot: new() { Origin = AgentBrief });
        }
        finally { h.Provider.Release.TrySetResult(); }
        await drain.WaitAsync(TimeSpan.FromSeconds(10));

        var expected = new TurnOrigin { Trigger = "user", RootThreadId = thread.Id, RootTurnId = first.Turn.Id };
        Assert.Equal(expected, Assert.Single(thread.Turns).Origin);
        Assert.Equal(expected, Assert.Single((await h.Store.LoadThreadAsync(thread.Id))!.Turns).Origin);
    }
}
