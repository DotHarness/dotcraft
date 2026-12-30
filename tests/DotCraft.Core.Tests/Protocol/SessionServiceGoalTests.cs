using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using QueuedTurnInput = DotCraft.Sessions.QueuedTurnInput;
using SessionIdentity = DotCraft.Sessions.SessionIdentity;
using TokenUsageInfo = DotCraft.Sessions.TokenUsageInfo;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceGoalTests : IDisposable
{
    private readonly string _tempDir;
    private readonly ThreadStore _store;
    private readonly SessionService _service;

    public SessionServiceGoalTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "SSGoal_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);

        _store = new ThreadStore(_tempDir);
        var persistence = new SessionPersistenceService(_store);
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false };
        var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new AutoApproveApprovalService(),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            toolSources: Array.Empty<IToolSource>());
        var defaultAgent = agentFactory.CreateAgentForMode(AgentMode.Agent);
        _service = new SessionService(agentFactory, defaultAgent, persistence, new SessionGate());
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch { }
    }

    [Fact]
    public async Task ThreadWithGoalsOff_RejectsNewGoalsAndHidesGoalTools()
    {
        var chatClient = new RecordingUsageChatClient([UsageUpdate(1, 1)]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = new SessionService(
            agentFactory,
            agentFactory.CreateDefaultAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
        var identity = new SessionIdentity { ChannelName = "test", UserId = "user1", WorkspacePath = _tempDir };
        var ordinary = await service.CreateThreadAsync(identity);
        var goalless = await service.CreateThreadAsync(identity, new ThreadConfiguration { Goals = false });

        await DrainAsync(service.SubmitInputAsync(ordinary.Id, [new TextContent("Hello")]));
        Assert.Contains(chatClient.LastOptions?.Tools ?? [], tool => tool.Name == GoalToolNames.CreateGoal);
        await DrainAsync(service.SubmitInputAsync(goalless.Id, [new TextContent("Hello")]));
        Assert.DoesNotContain(chatClient.LastOptions?.Tools ?? [], tool => tool.Name == GoalToolNames.CreateGoal);

        await Assert.ThrowsAsync<NotSupportedException>(() =>
            service.SetThreadGoalAsync(goalless.Id, new ThreadGoalUpdate { Objective = "Ship goal M1" }));
        Assert.Null(await service.GetThreadGoalAsync(goalless.Id));
    }

    [Fact]
    public async Task TurningGoalsOff_LeavesTheActiveGoalInert()
    {
        var chatClient = new RecordingUsageChatClient([UsageUpdate(12, 8)]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = true });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(
            new SessionIdentity { ChannelName = "test", UserId = "user1", WorkspacePath = _tempDir });
        var goal = await service.SetThreadGoalAsync(thread.Id, new ThreadGoalUpdate { Objective = "Ship goal M1" });

        await service.UpdateThreadConfigurationAsync(thread.Id, new ThreadConfiguration { Goals = false });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("Hello")]));

        Assert.DoesNotContain(chatClient.CapturedMessages, message => message.Text.Contains(goal.Objective));
        Assert.False(await WaitUntilAsync(() => chatClient.StreamingCallCount > 1, TimeSpan.FromMilliseconds(300)));
        Assert.Equal(goal, await service.GetThreadGoalAsync(thread.Id));
        Assert.True((await service.ClearThreadGoalAsync(thread.Id)).Cleared);
    }

    [Fact]
    public async Task TurningGoalsOffDuringATurn_AppliesFromTheNextTurn()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent("call-noop", "NoopTool", new Dictionary<string, object?>())
                ])
            ],
            [new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("done")])]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = true });
        SessionService service = null!;
        SessionThread thread = null!;
        service = CreateStreamingService(
            agentFactory,
            chatClient,
            [AIFunctionFactory.Create(async () =>
            {
                await service.UpdateThreadConfigurationAsync(thread.Id, new ThreadConfiguration { Goals = false });
                return "tool ok";
            }, name: "NoopTool")]);
        thread = await service.CreateThreadAsync(
            new SessionIdentity { ChannelName = "test", UserId = "user1", WorkspacePath = _tempDir });
        await service.SetThreadGoalAsync(thread.Id, new ThreadGoalUpdate { Objective = "Ship goal M1" });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")]));

        Assert.DoesNotContain(
            chatClient.CapturedRequests[1].Skip(chatClient.CapturedRequests[0].Count),
            message => message.Role != ChatRole.Assistant && message.Role != ChatRole.Tool);
        Assert.False(await WaitUntilAsync(() => chatClient.CapturedRequests.Count > 2, TimeSpan.FromMilliseconds(300)));
    }

    [Fact]
    public async Task SetThreadGoalAsync_CreatesReadableGoal()
    {
        var thread = await _service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });

        var goal = await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Ship goal M1", TokenBudget = 12000, HasTokenBudget = true });

        Assert.Equal(thread.Id, goal.ThreadId);
        Assert.StartsWith("goal_", goal.GoalId);
        Assert.Equal("Ship goal M1", goal.Objective);
        Assert.Equal(ThreadGoalStatus.Active, goal.Status);
        Assert.Equal(12000, goal.TokenBudget);
        Assert.Equal(0, goal.TokensUsed.TotalTokens);

        var loaded = await _service.GetThreadGoalAsync(thread.Id);
        Assert.Equal(goal, loaded);
    }

    [Fact]
    public async Task SubmitInputAsync_InjectsGoalContext_AndAccountsUsage()
    {
        var chatClient = new RecordingUsageChatClient([
            UsageUpdate(input: 12, output: 8),
            new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")])
        ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Ship <runtime> safely", TokenBudget = 100, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("continue")]));

        var text = string.Join(
            Environment.NewLine,
            chatClient.CapturedMessages.Select(static message =>
                string.Concat(message.Contents.OfType<TextContent>().Select(static content => content.Text))));
        Assert.Contains("## Thread Goal", text);
        Assert.Contains("Status: Active", text);
        Assert.Contains("&lt;runtime&gt;", text);
        Assert.Contains("## Thread Goal Usage", text);

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(20, goal.TokensUsed.TotalTokens);
        Assert.Equal(ThreadGoalStatus.Active, goal.Status);
    }

    [Fact]
    public async Task SubmitInputAsync_MarksGoalBudgetLimited_WhenBillingUsageReachesBudget()
    {
        var chatClient = new RecordingUsageChatClient([
            UsageUpdate(input: 9, output: 3),
            new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")])
        ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Stay in budget", TokenBudget = 10, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")]));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(12, goal.TokensUsed.TotalTokens);
        Assert.Equal(ThreadGoalStatus.BudgetLimited, goal.Status);
        Assert.Equal(1, chatClient.StreamingCallCount);
        var loadedThread = await service.GetThreadAsync(thread.Id);
        Assert.Empty(loadedThread.QueuedInputs);
    }

    [Fact]
    public async Task SubmitInputAsync_AccountsBudgetLimitedGoalUsage()
    {
        var chatClient = new RecordingUsageChatClient([
            UsageUpdate(input: 7, output: 3),
            new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")])
        ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Wrap up within budget", TokenBudget = 1, HasTokenBudget = true });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Status = ThreadGoalStatus.BudgetLimited },
            GoalSetMode.UpdateOnly);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("wrap up")]));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(ThreadGoalStatus.BudgetLimited, goal.Status);
        Assert.Equal(10, goal.TokensUsed.TotalTokens);
        Assert.Equal(1, chatClient.StreamingCallCount);
        var loadedThread = await service.GetThreadAsync(thread.Id);
        Assert.Empty(loadedThread.QueuedInputs);
    }

    [Fact]
    public async Task SubmitInputAsync_InjectsBudgetLimitSteeringAfterCumulativeToolRoundUsage()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                UsageUpdate(input: 9, output: 3),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent("call-first", "NoopTool", new Dictionary<string, object?>())
                ])
            ],
            [
                UsageUpdate(input: 9, output: 3),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent("call-second", "NoopTool", new Dictionary<string, object?>())
                ])
            ],
            [
                new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("wrapped")])
            ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateStreamingService(
            agentFactory,
            chatClient,
            [AIFunctionFactory.Create(() => "tool ok", name: "NoopTool")]);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Stay in budget", TokenBudget = 20, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")]));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(24, goal.TokensUsed.TotalTokens);
        Assert.Equal(ThreadGoalStatus.BudgetLimited, goal.Status);
        Assert.Equal(3, chatClient.CapturedRequests.Count);
        Assert.DoesNotContain(chatClient.CapturedRequests[1], IsBudgetSteering);
        Assert.Contains(chatClient.CapturedRequests[2], IsBudgetSteering);

        static bool IsBudgetSteering(ChatMessage message) =>
            message.Role == ChatRole.System
            && MessageText(message).Contains("budget_limited", StringComparison.Ordinal);
    }

    [Fact]
    public async Task SubmitInputAsync_DeliversBudgetSteeringAndUserGuidanceAtOneBoundary()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                UsageUpdate(input: 9, output: 3),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent("call-noop", "NoopTool", new Dictionary<string, object?>())
                ])
            ],
            [
                new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("wrapped")])
            ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        SessionService service = null!;
        SessionThread thread = null!;
        service = CreateStreamingService(
            agentFactory,
            chatClient,
            [AIFunctionFactory.Create(async () =>
            {
                await service.SteerTurnAsync(thread.Id, thread.Turns.Single().Id, [new TextContent("also update the changelog")]);
                return "tool ok";
            }, name: "NoopTool")]);
        thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Stay in budget", TokenBudget = 10, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")]));

        Assert.Equal(2, chatClient.CapturedRequests.Count);
        var request = chatClient.CapturedRequests[1];
        var steering = request.FindIndex(message =>
            message.Role == ChatRole.System
            && MessageText(message).Contains("budget_limited", StringComparison.Ordinal));
        var guidance = request.FindIndex(message =>
            message.Role == ChatRole.User
            && MessageText(message).Contains("also update the changelog", StringComparison.Ordinal));
        Assert.True(steering >= 0);
        Assert.True(guidance > steering);
    }

    [Fact]
    public async Task SubmitInputAsync_ParallelToolCompletionAccountsBudgetUsageOnce()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                UsageUpdate(input: 9, output: 3),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent("call-a", "NoopTool", new Dictionary<string, object?>()),
                    new FunctionCallContent("call-b", "NoopTool", new Dictionary<string, object?>())
                ])
            ],
            [
                new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("wrapped")])
            ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var bothToolsStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var starts = 0;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var service = CreateStreamingService(
            agentFactory,
            chatClient,
            [AIFunctionFactory.Create(async (CancellationToken ct) =>
            {
                if (Interlocked.Increment(ref starts) == 2)
                    bothToolsStarted.TrySetResult();
                await bothToolsStarted.Task.WaitAsync(ct);
                return "tool ok";
            }, name: "NoopTool")],
            allowConcurrentInvocation: true);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Stay in budget once", TokenBudget = 10, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")], ct: timeout.Token));
        Assert.True(bothToolsStarted.Task.IsCompletedSuccessfully);

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(12, goal.TokensUsed.TotalTokens);
        Assert.Equal(ThreadGoalStatus.BudgetLimited, goal.Status);
        var budgetSteeringCount = chatClient.CapturedRequests
            .SelectMany(request => request)
            .Count(message => message.Role == ChatRole.System
                && MessageText(message).Contains("budget_limited", StringComparison.Ordinal));
        Assert.Equal(1, budgetSteeringCount);
    }

    [Fact]
    public async Task SubmitInputAsync_UpdateGoalToolDoesNotInjectBudgetLimitSteering()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                UsageUpdate(input: 9, output: 3),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent(
                        "call-update",
                        GoalToolNames.UpdateGoal,
                        new Dictionary<string, object?> { ["status"] = "complete" })
                ])
            ],
            [
                new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("reported")])
            ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var goalTools = agentFactory.CreateToolsForMode(AgentMode.Agent)
            .Where(tool => tool.Name is GoalToolNames.GetGoal or GoalToolNames.CreateGoal or GoalToolNames.UpdateGoal)
            .ToList();
        var service = CreateStreamingService(agentFactory, chatClient, goalTools, useFactoryAgent: true);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Complete despite budget", TokenBudget = 10, HasTokenBudget = true });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("finish")]));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(ThreadGoalStatus.Complete, goal.Status);
        Assert.Equal(12, goal.TokensUsed.TotalTokens);
        Assert.DoesNotContain(chatClient.CapturedRequests.SelectMany(request => request), message =>
            message.Role == ChatRole.System
            && MessageText(message).Contains("budget_limited", StringComparison.Ordinal));
    }

    [Fact]
    public async Task SetThreadGoalAsync_ObjectiveUpdate_PreservesUsageAndCreatedAt()
    {
        var thread = await _service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        var original = await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "First objective", TokenBudget = 100, HasTokenBudget = true });
        await _store.AccountThreadGoalUsageAsync(
            thread.Id,
            original.GoalId,
            new TokenUsageInfo { InputTokens = 8, TotalTokens = 8 },
            2,
            GoalAccountingMode.ActiveOnly);

        var updated = await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Updated objective" });

        Assert.Equal(original.GoalId, updated.GoalId);
        Assert.Equal(original.CreatedAt, updated.CreatedAt);
        Assert.Equal("Updated objective", updated.Objective);
        Assert.Equal(8, updated.TokensUsed.TotalTokens);
        Assert.Equal(2, updated.TimeUsedSeconds);
        Assert.Equal(100, updated.TokenBudget);
    }

    [Fact]
    public async Task SetThreadGoalAsync_CreateOnly_FailsUntilExistingGoalIsComplete()
    {
        var thread = await _service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        var first = await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "First objective" },
            GoalSetMode.CreateOnly);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            _service.SetThreadGoalAsync(
                thread.Id,
                new ThreadGoalUpdate { Objective = "Second objective" },
                GoalSetMode.CreateOnly));

        await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Status = ThreadGoalStatus.Complete },
            GoalSetMode.UpdateOnly);

        var second = await _service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Second objective" },
            GoalSetMode.CreateOnly);

        Assert.NotEqual(first.GoalId, second.GoalId);
        Assert.Equal("Second objective", second.Objective);
        Assert.Equal(ThreadGoalStatus.Active, second.Status);
        Assert.Equal(0, second.TokensUsed.TotalTokens);
    }

    [Fact]
    public async Task GoalTools_ArePublishedInAgentAndPlanModes()
    {
        var memory = new MemoryStore(_tempDir);
        var skills = new SkillsLoader(_tempDir);
        var config = AppConfigTestFactory.CreateOpenAI();
        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: memory,
            skillsLoader: skills,
            approvalService: new AutoApproveApprovalService(),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            toolSources: [new GoalToolSource(config)]);

        var agentTools = agentFactory.CreateToolsForMode(AgentMode.Agent).Select(tool => tool.Name).ToArray();
        var planTools = agentFactory.CreateToolsForMode(AgentMode.Plan).Select(tool => tool.Name).ToArray();

        Assert.Contains(GoalToolNames.GetGoal, agentTools);
        Assert.Contains(GoalToolNames.CreateGoal, agentTools);
        Assert.Contains(GoalToolNames.UpdateGoal, agentTools);
        Assert.Equal(agentTools, planTools);
    }

    [Fact]
    public async Task SetThreadGoalAsync_OnEmptyThread_DoesNotStartAutoContinuation()
    {
        var chatClient = new CompleteGoalChatClient();
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = true });
        var service = new SessionService(
            agentFactory,
            agentFactory.CreateDefaultAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());

        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });

        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Wait for the first user turn" });

        var started = await WaitUntilAsync(
            () => chatClient.CallCount > 0,
            TimeSpan.FromMilliseconds(300));

        var loadedThread = await service.GetThreadAsync(thread.Id);
        Assert.False(started);
        Assert.Equal(0, chatClient.CallCount);
        Assert.Empty(loadedThread.Turns);
    }

    [Fact]
    public async Task SubmitInputAsync_PersistsSentAsGoal_OnUserMessageItem()
    {
        var chatClient = new RecordingUsageChatClient([
            UsageUpdate(input: 1, output: 1),
            new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")])
        ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("Ship the thing")],
            inputSnapshot: new SessionInputSnapshot { SentAsGoal = true }));
        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("looks good")]));

        var turns = await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending).ToListAsync();
        Assert.Equal(2, turns.Count);
        var goalPayload = Assert.IsType<UserMessagePayload>(turns[0].Input!.Payload);
        Assert.True(goalPayload.SentAsGoal);
        var plainPayload = Assert.IsType<UserMessagePayload>(turns[1].Input!.Payload);
        Assert.NotEqual(true, plainPayload.SentAsGoal);
    }

    [Fact]
    public async Task AutoContinuation_BroadcastsGoalCompletionAndPersistsNoUserMessage()
    {
        var chatClient = new CompleteGoalChatClient(completeOnCall: 2);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = true });
        var service = new SessionService(
            agentFactory,
            agentFactory.CreateDefaultAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("initial request")]));

        var completedGoal = new TaskCompletionSource<ThreadGoal>(TaskCreationOptions.RunContinuationsAsynchronously);
        service.ThreadGoalUpdatedForBroadcast = (goal, _) =>
        {
            if (goal.Status == ThreadGoalStatus.Complete)
                completedGoal.TrySetResult(goal);
        };

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        using var observation = await service.ObserveThreadAsync(thread.Id, ct: timeout.Token);
        using (SessionService.SuppressGoalBroadcastNotifications())
        {
            await service.SetThreadGoalAsync(
                thread.Id,
                new ThreadGoalUpdate { Objective = "Continue silently" },
                ct: timeout.Token);
        }

        var terminal = await observation.Events.FirstAsync(evt => evt.EventType is
            SessionEventType.TurnCompleted or SessionEventType.TurnFailed or SessionEventType.TurnCancelled, timeout.Token);
        Assert.Equal(SessionEventType.TurnCompleted, terminal.EventType);
        var goal = await completedGoal.Task.WaitAsync(timeout.Token);
        Assert.Equal(thread.Id, goal.ThreadId);

        var turns = await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending).ToListAsync();
        Assert.Equal(2, turns.Count);
        Assert.NotNull(turns[0].Input);
        Assert.Null(turns[1].Input);
        Assert.DoesNotContain(turns[1].Items, item => item.Type == ItemType.UserMessage);
    }

    [Fact]
    public async Task SubmitInputAsync_SentAsGoal_OnIdleExistingThread_SetsActiveGoalWithoutDuplicateTurn()
    {
        var chatClient = new CompleteGoalChatClient(completeOnCall: 2);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = true });
        var service = new SessionService(
            agentFactory,
            agentFactory.CreateDefaultAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());

        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("earlier turn")]));

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("Find a loader plan and finish it")],
            inputSnapshot: new SessionInputSnapshot
            {
                DisplayText = "Find a loader plan and finish it",
                SentAsGoal = true
            }));

        var turns = await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending).ToListAsync();
        Assert.Equal(2, turns.Count);
        var goalPayload = Assert.IsType<UserMessagePayload>(turns[1].Input!.Payload);
        Assert.True(goalPayload.SentAsGoal);
        Assert.Equal("Find a loader plan and finish it", goalPayload.Text);

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal("Find a loader plan and finish it", goal.Objective);
        Assert.Equal(ThreadGoalStatus.Complete, goal.Status);
    }

    private SessionService CreateService(AgentFactory agentFactory, IChatClient chatClient)
    {
        var defaultAgent = chatClient.AsAIAgent();
        return new SessionService(
            agentFactory,
            defaultAgent,
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
    }

    private SessionService CreateStreamingService(
        AgentFactory agentFactory,
        IChatClient chatClient,
        IReadOnlyList<AITool> tools,
        bool allowConcurrentInvocation = false,
        bool useFactoryAgent = false)
    {
        var invokingClient = new StreamingFunctionInvokingChatClient(chatClient)
        {
            AllowConcurrentInvocation = allowConcurrentInvocation
        };
        var defaultAgent = useFactoryAgent
            ? agentFactory.CreateDefaultAgent()
            : invokingClient.AsAIAgent(new ChatOptions { Tools = tools.ToList() });
        return new SessionService(
            agentFactory,
            defaultAgent,
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
    }

    private AgentFactory CreateAgentFactory(IChatClient chatClient, Action<AppConfig>? configureConfig = null)
    {
        var config = AppConfigTestFactory.CreateOpenAI();
        configureConfig?.Invoke(config);
        return new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new AutoApproveApprovalService(),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolSources: [new GoalToolSource(config)]);
    }

    private static ChatResponseUpdate UsageUpdate(long input, long output) =>
        new()
        {
            Role = ChatRole.Assistant,
            Contents =
            [
                new UsageContent(new UsageDetails
                {
                    InputTokenCount = input,
                    OutputTokenCount = output
                })
            ]
        };

    private static string MessageText(ChatMessage message) =>
        string.Concat(message.Contents.OfType<TextContent>().Select(content => content.Text));

    private static async Task DrainAsync(IAsyncEnumerable<SessionEvent> events)
    {
        await foreach (var _ in events)
        {
        }
    }

    private static async Task<bool> WaitUntilAsync(Func<bool> condition, TimeSpan timeout)
    {
        var deadline = DateTimeOffset.UtcNow + timeout;
        while (DateTimeOffset.UtcNow < deadline)
        {
            if (condition())
                return true;
            await Task.Delay(25);
        }

        return condition();
    }

    private sealed class RecordingUsageChatClient(ChatResponseUpdate[] updates) : IChatClient
    {
        public ChatOptions? LastOptions { get; private set; }

        public List<ChatMessage> CapturedMessages { get; } = [];
        public int StreamingCallCount { get; private set; }

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("ok")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            LastOptions = options;
            StreamingCallCount++;
            CapturedMessages.Clear();
            CapturedMessages.AddRange(chatMessages);
            foreach (var update in updates)
                yield return update;
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }

    private sealed class ScriptedStreamingChatClient(params ChatResponseUpdate[][] responses) : IChatClient
    {
        public List<List<ChatMessage>> CapturedRequests { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("ok")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var requestIndex = CapturedRequests.Count;
            CapturedRequests.Add(chatMessages.ToList());
            var updates = requestIndex < responses.Length
                ? responses[requestIndex]
                : Array.Empty<ChatResponseUpdate>();
            foreach (var update in updates)
                yield return update;
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }

    private sealed class BlockingUsageChatClient(
        TaskCompletionSource firstUsageAccounted,
        TaskCompletionSource continueStreaming) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("ok")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            yield return UsageUpdate(input: 3, output: 2);
            firstUsageAccounted.SetResult();
            await continueStreaming.Task.WaitAsync(cancellationToken);
            yield return UsageUpdate(input: 6, output: 4);
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")]);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }

    private sealed class CompleteGoalChatClient(int completeOnCall = 1) : IChatClient
    {
        private int _callCount;
        public int CallCount => _callCount;

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("done")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            _callCount += 1;
            if (_callCount == completeOnCall)
            {
                yield return new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent(
                        "call-complete-goal",
                        GoalToolNames.UpdateGoal,
                        new Dictionary<string, object?> { ["status"] = "complete" })
                ]);
            }
            else
            {
                yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("done")]);
            }

            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
