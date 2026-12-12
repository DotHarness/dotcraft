using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using SessionIdentity = DotCraft.Sessions.SessionIdentity;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using AgentMessagePayload = DotCraft.Sessions.AgentMessagePayload;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using TokenUsageInfo = DotCraft.Sessions.TokenUsageInfo;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;
using DotCraft.Tools;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceContextUsageSnapshotTests : IDisposable
{
    private readonly string _tempDir;

    public SessionServiceContextUsageSnapshotTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "ContextUsage_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, true); }
        catch { }
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_ReturnsNullWithoutCreatingATrackerForBlankOrUnknownThreads()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);

        Assert.Null(service.TryGetContextUsageSnapshot(""));
        Assert.Null(service.TryGetContextUsageSnapshot("   "));
        Assert.Null(service.TryGetContextUsageSnapshot("thread-missing"));
        Assert.Null(agentFactory.TryGetTokenTracker("thread-missing"));
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_ReturnsZeroSnapshot_ForFreshThread()
    {
        const string threadId = "thread-fresh";

        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);
        var identity = new SessionIdentity
        {
            WorkspacePath = _tempDir,
            ChannelName = "desktop",
            UserId = "user"
        };
        await service.CreateThreadAsync(identity, threadId: threadId);

        var snapshot = service.TryGetContextUsageSnapshot(threadId);

        Assert.NotNull(snapshot);
        var threshold = agentFactory.CompactionPipeline.EvaluateThreshold(0);
        Assert.Equal(threshold.Tokens, snapshot!.Tokens);
        Assert.Equal(agentFactory.CompactionPipeline.EffectiveContextWindow, snapshot.ContextWindow);
        Assert.Equal(threshold.AutoThreshold, snapshot.AutoCompactThreshold);
        Assert.Equal(threshold.WarningThreshold, snapshot.WarningThreshold);
        Assert.Equal(threshold.ErrorThreshold, snapshot.ErrorThreshold);
        Assert.Equal(threshold.PercentLeft, snapshot.PercentLeft);
        Assert.Null(agentFactory.TryGetTokenTracker(threadId));
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_UsesThreadModelOverrideWindow_WhenContextWindowIsInferred()
    {
        const string threadId = "thread-model-override";
        var config = AppConfigTestFactory.CreateOpenAI(model: "mimo-v2.5-pro");
        ModelCatalog.ApplyToConfig(
            config,
            globalConfigPath: null,
            workspaceConfigPath: null);

        await using var agentFactory = CreateAgentFactory(config);
        var service = CreateSessionService(agentFactory);
        var identity = new SessionIdentity
        {
            WorkspacePath = _tempDir,
            ChannelName = "desktop",
            UserId = "user"
        };
        await service.CreateThreadAsync(
            identity,
            new ThreadConfiguration { Model = "provider/glm-5.1" },
            threadId: threadId);

        var snapshot = service.TryGetContextUsageSnapshot(threadId);

        Assert.NotNull(snapshot);
        Assert.Equal(182_752, snapshot!.ContextWindow);
        Assert.Equal(169_752, snapshot.AutoCompactThreshold);
    }

    [Theory]
    [InlineData(-1, 902_000, 889_000)]
    [InlineData(256_000, 236_000, 223_000)]
    public async Task TryGetContextUsageSnapshot_UsesClientBudget(int budget, int expectedWindow, int expectedThreshold)
    {
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-5.5");
        config.Compaction.MaxContextWindow = budget;
        ModelCatalog.ApplyToConfig(
            config,
            globalConfigPath: null,
            workspaceConfigPath: null);

        await using var agentFactory = CreateAgentFactory(config);
        var service = CreateSessionService(agentFactory);
        var identity = new SessionIdentity
        {
            WorkspacePath = _tempDir,
            ChannelName = "desktop",
            UserId = "user"
        };

        await service.CreateThreadAsync(identity,
            new ThreadConfiguration { Model = "gpt-5.5" }, threadId: "thread-catalog-window");

        var snapshot = service.TryGetContextUsageSnapshot("thread-catalog-window");
        Assert.NotNull(snapshot);
        Assert.Equal(expectedWindow, snapshot.ContextWindow);
        Assert.Equal(expectedThreshold, snapshot.AutoCompactThreshold);
    }

    [Theory]
    [InlineData(-1, 1_000_000, 902_000, 987_000)]
    [InlineData(-1, 300_000, 902_000, 287_000)]
    [InlineData(256_000, 400_000, 236_000, 387_000)]
    public async Task TryGetContextUsageSnapshot_UsesThreadAutoCompactWindow(
        int budget, int window, int expectedAuto, int expectedThreshold)
    {
        const string threadId = "thread-window";
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-5.5");
        config.Compaction.MaxContextWindow = budget;
        ModelCatalog.ApplyToConfig(config, globalConfigPath: null, workspaceConfigPath: null);
        await using var agentFactory = CreateAgentFactory(config);
        var service = CreateSessionService(agentFactory);
        var thread = await service.CreateThreadAsync(CreateIdentity(),
            new ThreadConfiguration { Model = "gpt-5.5" }, threadId: threadId);

        await service.UpdateThreadConfigurationAsync(threadId, WithWindow(thread.Configuration!, window));

        var snapshot = service.TryGetContextUsageSnapshot(threadId);
        Assert.NotNull(snapshot);
        Assert.Equal(window, snapshot!.ContextWindow);
        Assert.Equal(expectedAuto, snapshot.AutoContextWindow);
        Assert.Equal(expectedThreshold, snapshot.AutoCompactThreshold);

        await service.UpdateThreadConfigurationAsync(threadId, WithWindow(thread.Configuration!, null));
        var auto = service.TryGetContextUsageSnapshot(threadId);
        Assert.Equal(expectedAuto, auto!.ContextWindow);
        Assert.Equal(expectedAuto, auto.AutoContextWindow);
    }

    [Theory]
    [InlineData(400_000, 400_000, 387_000)]
    [InlineData(1_000_000, 902_000, 889_000)]
    public async Task TryGetContextUsageSnapshot_LowersAutoToTheDefaultAutoCompactWindow(
        int preferred, int expectedAuto, int expectedThreshold)
    {
        const string threadId = "thread-default-window";
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-5.5");
        ModelCatalog.ApplyToConfig(config, globalConfigPath: null, workspaceConfigPath: null);
        await using var agentFactory = CreateAgentFactory(config);
        var service = CreateSessionService(agentFactory);
        var thread = await service.CreateThreadAsync(CreateIdentity(),
            new ThreadConfiguration { Model = "gpt-5.5" }, threadId: threadId);

        config.Compaction.AutoCompactWindow = preferred;

        var snapshot = service.TryGetContextUsageSnapshot(threadId);
        Assert.Equal(expectedAuto, snapshot!.ContextWindow);
        Assert.Equal(expectedAuto, snapshot.AutoContextWindow);
        Assert.Equal(expectedThreshold, snapshot.AutoCompactThreshold);

        await service.UpdateThreadConfigurationAsync(threadId, WithWindow(thread.Configuration!, 500_000));
        Assert.Equal(500_000, service.TryGetContextUsageSnapshot(threadId)!.ContextWindow);
    }

    [Fact]
    public void ResolveCompactionConfig_DefaultAutoCompactWindow_KeepsEarlierSubscriptionTriggerAsCeiling()
    {
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-5.5");
        config.Compaction.AutoCompactWindow = 500_000;
        var budget = new ProviderContextBudget(530_000);

        var lowered = ModelCatalog.ResolveCompactionConfig(config, "gpt-5.5", reportedCapacity: 1_000_000, providerBudget: budget);
        Assert.Equal(500_000, lowered.EffectiveContextWindow());
        Assert.Equal(477_000, lowered.AutoCompactThreshold());

        var perChat = ModelCatalog.ResolveCompactionConfig(config, "gpt-5.5", reportedCapacity: 1_000_000, providerBudget: budget, windowOverride: 500_000);
        Assert.Equal(500_000, perChat.EffectiveContextWindow());
        Assert.Equal(487_000, perChat.AutoCompactThreshold());

        config.Compaction.AutoCompactWindow = 400_000;
        var tighter = ModelCatalog.ResolveCompactionConfig(config, "gpt-5.5", reportedCapacity: 1_000_000, providerBudget: budget);
        Assert.Equal(400_000, tighter.EffectiveContextWindow());
        Assert.Equal(387_000, tighter.AutoCompactThreshold());
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_UsesTheHeaderWindowWithoutLoadingTheThread()
    {
        const string threadId = "thread-window-cold";
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-5.5");
        ModelCatalog.ApplyToConfig(config, globalConfigPath: null, workspaceConfigPath: null);
        await using (var agentFactory = CreateAgentFactory(config))
        {
            var service = CreateSessionService(agentFactory);
            var thread = await service.CreateThreadAsync(CreateIdentity(),
                new ThreadConfiguration { Model = "gpt-5.5" }, threadId: threadId);
            await service.UpdateThreadConfigurationAsync(threadId, WithWindow(thread.Configuration!, 300_000));
        }
        var store = new ThreadStore(_tempDir);
        await store.SaveContextUsageTokensAsync(threadId, 34_000);
        var header = await store.LoadThreadAsync(threadId);

        await using var restartedFactory = CreateAgentFactory(AppConfigTestFactory.CreateOpenAI());
        var restarted = CreateSessionService(restartedFactory);
        var snapshot = restarted.TryGetContextUsageSnapshot(header!);

        Assert.Equal(300_000, snapshot!.ContextWindow);
        Assert.Equal(902_000, snapshot.AutoContextWindow);
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_ReturnsNull_WhenSavedProviderIsRemoved()
    {
        const string threadId = "thread-removed-provider";
        await using (var agentFactory = CreateAgentFactory(AppConfigTestFactory.CreateAnthropic(providerId: "secondary")))
        {
            var service = CreateSessionService(agentFactory);
            await service.CreateThreadAsync(
                CreateIdentity(),
                new ThreadConfiguration { ProviderId = "secondary", Model = "claude-sonnet-4-5" },
                threadId: threadId);
        }
        var store = new ThreadStore(_tempDir);
        await store.SaveContextUsageTokensAsync(threadId, 34_000);
        var header = await store.LoadThreadAsync(threadId);

        await using var restartedFactory = CreateAgentFactory(AppConfigTestFactory.CreateOpenAI());
        var restarted = CreateSessionService(restartedFactory);

        Assert.Null(restarted.TryGetContextUsageSnapshot(header!));
    }

    [Fact]
    public async Task UpdateThreadConfigurationAsync_ReturnsToAuto_WhenModelChanges()
    {
        const string threadId = "thread-window-model";
        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);
        var thread = await service.CreateThreadAsync(CreateIdentity(), threadId: threadId);
        await service.UpdateThreadConfigurationAsync(threadId, WithWindow(thread.Configuration!, 500_000));

        var switched = WithWindow(thread.Configuration!, 500_000);
        switched.Model = "provider/glm-5.1";
        await service.UpdateThreadConfigurationAsync(threadId, switched);

        Assert.Null((await service.GetThreadAsync(threadId)).Configuration!.AutoCompactWindow);
        var snapshot = service.TryGetContextUsageSnapshot(threadId);
        Assert.Equal(snapshot!.AutoContextWindow, snapshot.ContextWindow);
    }

    [Fact]
    public async Task AutoCompactWindow_RejectsSizesBelowTheMinimum()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);
        var thread = await service.CreateThreadAsync(CreateIdentity(), threadId: "thread-window-min");

        await Assert.ThrowsAsync<ArgumentException>(() =>
            service.UpdateThreadConfigurationAsync(thread.Id, WithWindow(thread.Configuration!, 99_999)));
        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateThreadAsync(CreateIdentity(),
            new ThreadConfiguration { AutoCompactWindow = 50_000 }, threadId: "thread-window-small"));
    }

    private SessionIdentity CreateIdentity() => new()
    {
        WorkspacePath = _tempDir,
        ChannelName = "desktop",
        UserId = "user"
    };

    private static ThreadConfiguration WithWindow(ThreadConfiguration source, int? window)
    {
        var config = ThreadConfigurationCloner.Clone(source);
        config.AutoCompactWindow = window;
        return config;
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_UsesPersistedUsage_WhenTrackerExists()
    {
        const string threadId = "thread-active";

        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);
        var identity = new SessionIdentity
        {
            WorkspacePath = _tempDir,
            ChannelName = "desktop",
            UserId = "user"
        };
        await service.CreateThreadAsync(identity, threadId: threadId);
        var store = new ThreadStore(_tempDir);
        await store.SaveContextUsageTokensAsync(threadId, 34_000);

        var tracker = agentFactory.GetOrCreateTokenTracker(threadId);
        tracker.Update(12_345, 67);

        var snapshot = service.TryGetContextUsageSnapshot(threadId);

        Assert.NotNull(snapshot);

        var threshold = agentFactory.CompactionPipeline.EvaluateThreshold(34_000);
        Assert.Equal(threshold.Tokens, snapshot!.Tokens);
        Assert.Equal(agentFactory.CompactionPipeline.EffectiveContextWindow, snapshot.ContextWindow);
        Assert.Equal(threshold.AutoThreshold, snapshot.AutoCompactThreshold);
        Assert.Equal(threshold.WarningThreshold, snapshot.WarningThreshold);
        Assert.Equal(threshold.ErrorThreshold, snapshot.ErrorThreshold);
        Assert.Equal(threshold.PercentLeft, snapshot.PercentLeft);
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_IgnoresTurnTokenUsageAndHistory()
    {
        const string threadId = "thread-history";

        await using var agentFactory = CreateAgentFactory();
        var service = CreateSessionService(agentFactory);

        var identity = new SessionIdentity
        {
            WorkspacePath = _tempDir,
            ChannelName = "desktop",
            UserId = "user"
        };
        var thread = await service.CreateThreadAsync(identity, threadId: threadId);
        thread.Turns.Add(new SessionTurn
        {
            Id = "turn_001",
            ThreadId = threadId,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
            CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
            Items =
            [
                new SessionItem
                {
                    Id = "item_001",
                    TurnId = "turn_001",
                    Type = ItemType.UserMessage,
                    Status = ItemStatus.Completed,
                    CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
                    CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
                    Payload = new UserMessagePayload { Text = "Short user question" }
                },
                new SessionItem
                {
                    Id = "item_002",
                    TurnId = "turn_001",
                    Type = ItemType.AgentMessage,
                    Status = ItemStatus.Completed,
                    CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
                    CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-2),
                    Payload = new AgentMessagePayload { Text = "Short assistant answer" }
                }
            ],
            TokenUsage = new TokenUsageInfo
            {
                InputTokens = 12_000,
                OutputTokens = 400,
                TotalTokens = 12_400
            }
        });
        thread.Turns.Add(new SessionTurn
        {
            Id = "turn_002",
            ThreadId = threadId,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
            CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
            Items =
            [
                new SessionItem
                {
                    Id = "item_003",
                    TurnId = "turn_002",
                    Type = ItemType.UserMessage,
                    Status = ItemStatus.Completed,
                    CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
                    CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
                    Payload = new UserMessagePayload { Text = "Another short user question" }
                },
                new SessionItem
                {
                    Id = "item_004",
                    TurnId = "turn_002",
                    Type = ItemType.AgentMessage,
                    Status = ItemStatus.Completed,
                    CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
                    CompletedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
                    Payload = new AgentMessagePayload { Text = "Another short assistant answer" }
                }
            ],
            TokenUsage = new TokenUsageInfo
            {
                InputTokens = 80_000,
                OutputTokens = 800,
                TotalTokens = 80_800
            }
        });
        var store = new ThreadStore(_tempDir);
        await store.SaveContextUsageTokensAsync(threadId, 321);

        Assert.Null(agentFactory.TryGetTokenTracker(threadId));

        var snapshot = service.TryGetContextUsageSnapshot(threadId);

        Assert.NotNull(snapshot);
        var threshold = agentFactory.CompactionPipeline.EvaluateThreshold(321);
        Assert.Equal(threshold.Tokens, snapshot!.Tokens);
        Assert.Equal(agentFactory.CompactionPipeline.EffectiveContextWindow, snapshot.ContextWindow);
        Assert.Equal(threshold.AutoThreshold, snapshot.AutoCompactThreshold);
        Assert.Equal(threshold.WarningThreshold, snapshot.WarningThreshold);
        Assert.Equal(threshold.ErrorThreshold, snapshot.ErrorThreshold);
        Assert.Equal(threshold.PercentLeft, snapshot.PercentLeft);
        Assert.Null(agentFactory.TryGetTokenTracker(threadId));
    }

    [Fact]
    public async Task TryGetContextUsageSnapshot_LoadsPersistedUsage_AfterServiceRecreate()
    {
        const string threadId = "thread-recreated";

        await using (var agentFactory = CreateAgentFactory())
        {
            var service = CreateSessionService(agentFactory);
            var identity = new SessionIdentity
            {
                WorkspacePath = _tempDir,
                ChannelName = "desktop",
                UserId = "user"
            };
            await service.CreateThreadAsync(identity, threadId: threadId);
            var store = new ThreadStore(_tempDir);
            await store.SaveContextUsageTokensAsync(
                threadId,
                77_000,
                source: "history_estimate",
                isEstimate: true);
        }

        await using var recreatedAgentFactory = CreateAgentFactory();
        var recreatedService = CreateSessionService(recreatedAgentFactory);

        var snapshot = recreatedService.TryGetContextUsageSnapshot(threadId);

        Assert.NotNull(snapshot);
        var threshold = recreatedAgentFactory.CompactionPipeline.EvaluateThreshold(77_000);
        Assert.Equal(threshold.Tokens, snapshot!.Tokens);
        Assert.Equal(threshold.PercentLeft, snapshot.PercentLeft);
        Assert.Equal("history_estimate", snapshot.Source);
        Assert.True(snapshot.IsEstimate);
        Assert.Null(recreatedAgentFactory.TryGetTokenTracker(threadId));
    }

    private SessionService CreateSessionService(AgentFactory agentFactory)
    {
        var store = new ThreadStore(_tempDir);
        var persistence = new SessionPersistenceService(store);
        var defaultAgent = agentFactory.CreateAgentForMode(AgentMode.Agent);
        return new SessionService(agentFactory, defaultAgent, persistence, new SessionGate());
    }

    private AgentFactory CreateAgentFactory(AppConfig? config = null)
    {
        config ??= AppConfigTestFactory.CreateOpenAI();
        var memory = new MemoryStore(_tempDir);
        var skills = new SkillsLoader(_tempDir);
        return new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: memory,
            skillsLoader: skills,
            approvalService: new AutoApproveApprovalService(),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            toolSources: Array.Empty<IToolSource>());
    }
}
