using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    private const string ResidentThreadId = "resident-history";

    [Theory]
    [InlineData("plain", true)]
    [InlineData("pre-turn", true)]
    [InlineData("pre-turn", false)]
    [InlineData("post-turn", true)]
    [InlineData("mid-turn", true)]
    [InlineData("mid-turn", false)]
    [InlineData("reactive", true)]
    [InlineData("manual", false)]
    [InlineData("failed", true)]
    [InlineData("cancelled", true)]
    [InlineData("rollback", true)]
    public async Task LoadedThread_NextRequestMatchesColdReplayWithoutReadingTheRollout(string scenario, bool oauth)
    {
        var postTurnThreshold = scenario == "post-turn" ? 50 : 0;
        await using var factory = CreateFactory(oauth, postTurnThreshold, smallTail: !oauth);
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("committed-prefix")]));
        await RunScenarioAsync(service, scenario);
        if (scenario == "rollback")
            await service.RollbackThreadAsync(ResidentThreadId, 1);
        var rolloutPath = Directory.GetFiles(_workspace, ResidentThreadId + ".jsonl", SearchOption.AllDirectories).Single();
        var coldStartLength = new FileInfo(rolloutPath).Length;
        var coldStartUsage = ContextUsageCheckpoint.Capture(store, ResidentThreadId);

        var reads = store.RolloutReplayCount;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("next-request")]));
        Assert.Equal(reads, store.RolloutReplayCount);
        var warmRequest = _provider.Requests[^1];

        await store.FlushAndCloseAsync();
        await using (var rollout = new FileStream(rolloutPath, FileMode.Open, FileAccess.Write, FileShare.ReadWrite))
            rollout.SetLength(coldStartLength);
        var coldStore = new ThreadStore(Path.Combine(_workspace, ".craft"));
        await coldStartUsage.RestoreAsync(coldStore);
        await using var coldFactory = CreateFactory(oauth, postTurnThreshold, smallTail: !oauth);
        var cold = CreateResidentService(coldFactory, coldStore);
        await cold.ResumeThreadAsync(ResidentThreadId);
        await DrainAsync(cold.SubmitInputAsync(ResidentThreadId, [new TextContent("next-request")]));
        Assert.Equal(warmRequest, _provider.Requests[^1]);
    }

    [Fact]
    public async Task UnloadedThread_RebuildsHistoryOnceOnTheNextTurn()
    {
        await using var factory = CreateFactory();
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("before-unload")]));
        var delay = SessionService.ThreadIdleUnloadDelay;
        Assert.Equal(1, await service.UnloadIdleThreadsAsync(DateTimeOffset.UtcNow + delay, delay));

        var beforeReload = store.RolloutReplayCount;
        await service.ResumeThreadAsync(ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("after-reload")]));
        var afterReload = store.RolloutReplayCount;
        Assert.True(afterReload > beforeReload);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("still-loaded")]));
        Assert.Equal(afterReload, store.RolloutReplayCount);
        AssertContainsOnce(_provider.Requests[^1], "before-unload");
        AssertContainsOnce(_provider.Requests[^1], "after-reload");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SubscribedIdleThread_TrimsResidentHistoryWhileStayingLoaded(bool compact)
    {
        await using var factory = CreateFactory();
        await using var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        using var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("before-trim")]));

        if (compact)
        {
            await CompactAsync(service, ResidentThreadId);
            Assert.Single(_provider.Compactions);
        }

        using var subscription = new CancellationTokenSource();
        await using var events = service.SubscribeThreadAsync(ResidentThreadId, ct: subscription.Token)
            .GetAsyncEnumerator(subscription.Token);
        var pending = events.MoveNextAsync();
        var releases = 0;
        service.ThreadMemoryReleased = () => releases++;

        var trimAt = DateTimeOffset.UtcNow + SessionService.SubscribedIdleTrimDelay;
        var delay = SessionService.ThreadIdleUnloadDelay;
        Assert.Equal(0, await service.UnloadIdleThreadsAsync(trimAt.AddMinutes(-1), delay));
        Assert.True(store.ResidentProviderHistoryCount(ResidentThreadId) > 0);
        Assert.Equal(0, releases);
        Assert.Equal(0, await service.UnloadIdleThreadsAsync(trimAt, delay));
        Assert.Equal(0, store.ResidentProviderHistoryCount(ResidentThreadId));
        Assert.Equal(1, releases);
        Assert.Equal(0, await service.UnloadIdleThreadsAsync(trimAt.AddMinutes(1), delay));
        Assert.Equal(1, releases);
        Assert.NotNull(service.TryGetLoadedThread(ResidentThreadId));

        var beforeNextTurn = store.RolloutReplayCount;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("after-trim")]));
        var afterNextTurn = store.RolloutReplayCount;
        Assert.True(afterNextTurn > beforeNextTurn);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("warm-again")]));
        Assert.Equal(afterNextTurn, store.RolloutReplayCount);
        AssertContainsOnce(_provider.Requests[^1], compact ? "encrypted-test" : "before-trim");
        AssertContainsOnce(_provider.Requests[^1], "after-trim");

        Assert.True(await pending);
        await subscription.CancelAsync();
    }

    [Fact]
    public async Task LoadedThread_KeepsOnlyTheEffectiveProviderHistoryAcrossReplacements()
    {
        await using var factory = CreateFactory();
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);

        var retained = new List<int>();
        for (var i = 0; i < 3; i++)
        {
            await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent($"before-{i}")]));
            await CompactAsync(service, ResidentThreadId);
            await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent($"after-{i}")]));
            retained.Add(store.ResidentProviderHistoryCount(ResidentThreadId));
        }

        Assert.True(retained[0] > 0);
        Assert.Equal(retained[0], retained[^1]);
    }

    [Fact]
    public async Task RollbackPastAReplacement_NextRequestMatchesColdReplay()
    {
        await using var factory = CreateFactory();
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("first")]));
        await CompactAsync(service, ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("second")]));
        await CompactAsync(service, ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("third")]));
        await service.RollbackThreadAsync(ResidentThreadId, 2);
        var rolloutPath = Directory.GetFiles(_workspace, ResidentThreadId + ".jsonl", SearchOption.AllDirectories).Single();
        var coldStartLength = new FileInfo(rolloutPath).Length;
        var coldStartUsage = ContextUsageCheckpoint.Capture(store, ResidentThreadId);

        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("next-request")]));
        var warmRequest = _provider.Requests[^1];

        await store.FlushAndCloseAsync();
        await using (var rollout = new FileStream(rolloutPath, FileMode.Open, FileAccess.Write, FileShare.ReadWrite))
            rollout.SetLength(coldStartLength);
        var coldStore = new ThreadStore(Path.Combine(_workspace, ".craft"));
        await coldStartUsage.RestoreAsync(coldStore);
        await using var coldFactory = CreateFactory();
        var cold = CreateResidentService(coldFactory, coldStore);
        await cold.ResumeThreadAsync(ResidentThreadId);
        await DrainAsync(cold.SubmitInputAsync(ResidentThreadId, [new TextContent("next-request")]));
        Assert.Equal(warmRequest, _provider.Requests[^1]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ForkBeforeTheLatestReplacement_KeepsTheEarlierNativeCompaction(bool cutInsideTurn)
    {
        await using var factory = CreateFactory();
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("alpha")]));
        var firstTurnId = (await service.GetThreadAsync(ResidentThreadId)).Turns[^1].Id;
        await CompactAsync(service, ResidentThreadId);
        _provider.ReasoningNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("beta")]));
        var secondTurn = (await service.GetThreadAsync(ResidentThreadId)).Turns[^1];
        await CompactAsync(service, ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("gamma")]));

        var child = await service.ForkThreadAsync(ResidentThreadId, new ThreadForkOptions
        {
            ForkPoint = cutInsideTurn
                ? new ThreadForkPoint { TurnId = secondTurn.Id, ItemId = secondTurn.Input!.Id }
                : new ThreadForkPoint { TurnId = firstTurnId }
        });
        await DrainAsync(service.SubmitInputAsync(child.Id, [new TextContent("fork continuation")]));

        var request = _provider.Requests[^1];
        Assert.Contains("encrypted-test", request);
        Assert.DoesNotContain("old-reasoning-cache", request);
        Assert.DoesNotContain("gamma", request);
        if (cutInsideTurn)
            AssertContainsOnce(request, "beta");
        else
            Assert.DoesNotContain("beta", request);
    }

    [Fact]
    public async Task SideChatRetainsTheRunningRequestPrefixWithoutTakingItsResponse()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var parent = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("completed turn")]));

        SessionThread? sideChat = null;
        string[] parentPrefix = [];
        _provider.BeforeNextResponse = async ct =>
        {
            parentPrefix = InputItems(_provider.Requests[^1]);
            sideChat = await service.ForkThreadAsync(parent.Id, new ThreadForkOptions
            {
                Purpose = ThreadForkPurpose.SideChat
            }, ct);
            _provider.ReasoningNextResponse = true;
        };
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("running parent question")]));

        var fork = Assert.IsType<SessionThread>(sideChat);
        await DrainAsync(service.SubmitInputAsync(fork.Id, [new TextContent("side question")]));
        var request = _provider.Requests[^1];
        Assert.Equal(parentPrefix, InputItems(request).Take(parentPrefix.Length));
        Assert.DoesNotContain("old-reasoning-cache", request);
        AssertContainsOnce(request, "side question");
        Assert.Empty(_provider.Compactions);
    }

    [Fact]
    public async Task SideChatRetainsCompletedTextAfterTheRunningRequestWithoutTakingPendingTool()
    {
        const string completedText = "I checked the deployment status.";
        const string lateToolResult = "parent tool result after the fork";
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var toolStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseTool = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var factory = CreateFactory();
        var agent = factory.CreateAgentWithTools(
            [AIFunctionFactory.Create(async (CancellationToken ct) =>
            {
                toolStarted.TrySetResult();
                await releaseTool.Task.WaitAsync(ct);
                return lateToolResult;
            }, name: "GetStatus")], null, factory.RuntimeContext, "Use the status tool.");
        var service = new SessionService(factory, agent,
            new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft"))), new SessionGate());
        var parent = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("completed turn")]));

        _provider.ToolNextResponse = true;
        _provider.TextBeforeNextTool = completedText;
        var running = DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("check the deployment")], ct: deadline.Token));
        SessionThread fork;
        string[] parentPrefix;
        try
        {
            await toolStarted.Task.WaitAsync(deadline.Token);
            Assert.Contains(parent.Turns[^1].Items, item =>
                item.Status == ItemStatus.Completed && item.AsAgentMessage?.Text == completedText);
            parentPrefix = InputItems(_provider.Requests[^1]);
            fork = await service.ForkThreadAsync(parent.Id, new ThreadForkOptions
            {
                Purpose = ThreadForkPurpose.SideChat
            }, deadline.Token);
        }
        finally
        {
            releaseTool.TrySetResult();
            await running.WaitAsync(deadline.Token);
        }

        await DrainAsync(service.SubmitInputAsync(fork.Id, [new TextContent("what do we know?")], ct: deadline.Token));
        var request = _provider.Requests[^1];
        var input = InputItems(request);
        Assert.Equal(parentPrefix, input.Take(parentPrefix.Length));
        Assert.Contains(input.Skip(parentPrefix.Length), item => item.Contains(completedText, StringComparison.Ordinal));
        AssertContainsOnce(request, completedText);
        Assert.DoesNotContain("call_test", request);
        Assert.DoesNotContain(lateToolResult, request);
    }

    private static string[] InputItems(string request)
    {
        using var json = JsonDocument.Parse(request);
        return json.RootElement.GetProperty("input").EnumerateArray().Skip(1)
            .Select(item => item.GetRawText()).ToArray();
    }

    private async Task RunScenarioAsync(SessionService service, string scenario)
    {
        switch (scenario)
        {
            case "pre-turn":
                _provider.ReportHighUsageNextResponse = true;
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("high-usage")]));
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("compacted-before")]));
                break;
            case "post-turn":
                _provider.ReportHighUsageNextResponse = true;
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("compacted-after")]));
                break;
            case "mid-turn":
                _provider.ToolNextResponse = true;
                _provider.ReportHighUsageNextResponse = true;
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("check status")]));
                break;
            case "reactive":
                _provider.OverflowNextRequest = true;
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("overflow-request")]));
                break;
            case "manual":
                await CompactAsync(service, ResidentThreadId);
                break;
            case "failed":
            case "cancelled":
                var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _provider.BeforeNextResponse = async ct =>
                {
                    entered.SetResult();
                    if (scenario == "cancelled")
                        await Task.Delay(Timeout.Infinite, ct);
                    else
                        throw new InvalidDataException("fixture request failure");
                };
                var interrupted = DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("interrupted")]));
                await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
                if (scenario == "cancelled")
                {
                    var turnId = (await service.GetThreadAsync(ResidentThreadId)).Turns[^1].Id;
                    await service.CancelTurnAsync(ResidentThreadId, turnId);
                }
                await interrupted.WaitAsync(TimeSpan.FromSeconds(5));
                break;
            case "rollback":
                await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("rolled-back")]));
                break;
        }
    }

    [Fact]
    public async Task NativeCompactedThread_ColdTurnAndPromptSuggestionSkipNeutralModelHistoryReplay()
    {
        await using var factory = CreateFactory();
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("before-compact")]));
        await CompactAsync(service, ResidentThreadId);
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("after-compact")]));

        await service.UnloadIdleThreadsAsync(DateTimeOffset.UtcNow + SessionService.ThreadIdleUnloadDelay, SessionService.ThreadIdleUnloadDelay);
        Assert.Null(service.TryGetLoadedThread(ResidentThreadId));

        await service.ResumeThreadAsync(ResidentThreadId);
        var replaysBeforeColdTurn = store.RolloutReplayCount;
        _provider.ResponseText = "distinctive-final-answer";
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("cold-native-turn")]));
        _provider.ResponseText = "ok";
        Assert.Equal(replaysBeforeColdTurn + 1, store.RolloutReplayCount);
        AssertContainsOnce(_provider.Requests[^1], "encrypted-test");
        AssertContainsOnce(_provider.Requests[^1], "cold-native-turn");

        var latestTurnId = (await service.GetThreadAsync(ResidentThreadId)).Turns[^1].Id;
        var replaysBeforeSuggestionFork = store.RolloutReplayCount;
        var suggestionFork = await service.ForkThreadAsync(ResidentThreadId, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = new ThreadForkPoint { TurnId = latestTurnId, Position = "after" }
        });
        Assert.Equal(replaysBeforeSuggestionFork, store.RolloutReplayCount);
        var anchor = Assert.Single(suggestionFork.Turns);
        Assert.Equal(latestTurnId, anchor.Id);
        Assert.Empty(anchor.Items);

        await DrainAsync(service.SubmitInputAsync(suggestionFork.Id, [new TextContent("predict next")]));
        var suggestionRequest = _provider.Requests[^1];
        AssertContainsOnce(suggestionRequest, "encrypted-test");
        AssertContainsOnce(suggestionRequest, "cold-native-turn");
        AssertContainsOnce(suggestionRequest, "distinctive-final-answer");
        AssertContainsOnce(suggestionRequest, "predict next");
        Assert.True(
            suggestionRequest.IndexOf("distinctive-final-answer", StringComparison.Ordinal)
            < suggestionRequest.IndexOf("predict next", StringComparison.Ordinal));
    }

    [Fact]
    public async Task PreSamplingFailureAfterNativeCompaction_RecoversOnlyUncoveredTailWithoutReplayingEarlierHistory()
    {
        await using var factory = CreateFactory(configure: config =>
        {
            config.Compaction.ContextWindow = 200_000;
            config.Compaction.MaxConsecutiveFailures = 1;
        });
        var store = new ThreadStore(Path.Combine(_workspace, ".craft"));
        var service = CreateResidentService(factory, store);
        await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: ResidentThreadId);
        _provider.ToolNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("pre-compaction-payload-" + new string('x', 96 * 1024))]));
        await CompactAsync(service, ResidentThreadId);
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("high-usage-turn")]));
        var coveredTurnId = (await service.GetThreadAsync(ResidentThreadId)).Turns[^1].Id;

        _provider.FailCompactionForModel = "gpt-test";
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("failed-tail-input")]));
        var threadAfterFailure = await service.GetThreadAsync(ResidentThreadId);
        Assert.Equal(TurnStatus.Failed, threadAfterFailure.Turns[^1].Status);

        var tailOnly = await store.LoadModelHistoryAfterTurnAsync(threadAfterFailure, coveredTurnId, excludedTurnId: null);
        Assert.Contains(tailOnly, message => message.Text.Contains("failed-tail-input", StringComparison.Ordinal));
        Assert.DoesNotContain(tailOnly, message => message.Text.Contains("pre-compaction-payload-", StringComparison.Ordinal));
        Assert.DoesNotContain(tailOnly, message => message.Text.Contains("tool-result-tail", StringComparison.Ordinal));

        await service.UnloadIdleThreadsAsync(DateTimeOffset.UtcNow + SessionService.ThreadIdleUnloadDelay, SessionService.ThreadIdleUnloadDelay);
        Assert.Null(service.TryGetLoadedThread(ResidentThreadId));
        await service.ResumeThreadAsync(ResidentThreadId);

        _provider.FailCompactionForModel = null;
        var replaysBefore = store.RolloutReplayCount;
        await DrainAsync(service.SubmitInputAsync(ResidentThreadId, [new TextContent("recovery-turn")]));
        Assert.Equal(replaysBefore + 1, store.RolloutReplayCount);
        var request = _provider.Requests[^1];
        AssertContainsOnce(request, "encrypted-test");
        AssertContainsOnce(request, "failed-tail-input");
        AssertContainsOnce(request, "recovery-turn");
        Assert.DoesNotContain("tool-result-tail", request);
    }

    private static SessionService CreateResidentService(AgentFactory factory, ThreadStore store)
    {
        var agent = factory.CreateAgentWithTools(
            [AIFunctionFactory.Create(() => "tool-result-tail", name: "GetStatus")],
            null,
            factory.RuntimeContext,
            "Use the status tool.");
        return new SessionService(factory, agent, new SessionPersistenceService(store), new SessionGate());
    }
}
