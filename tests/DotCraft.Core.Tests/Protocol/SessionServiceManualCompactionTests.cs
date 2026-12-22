using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using DotCraft.Hooks;
using DotCraft.Memory;
using DotCraft.Protocol;
using DotCraft.Tools;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using DotCraft.Sessions.Wire;
using SessionIdentity = DotCraft.Sessions.SessionIdentity;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using AgentMessagePayload = DotCraft.Sessions.AgentMessagePayload;
using SystemNoticePayload = DotCraft.Sessions.SystemNoticePayload;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceManualCompactionTests : IDisposable
{
    private readonly string _tempDir;

    public SessionServiceManualCompactionTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "ManualCompact_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, true); }
        catch { }
    }

    [Fact]
    public async Task CompactThreadAsync_Success_EmitsEventsPersistsNoticeAndUpdatesUsage()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SummaryChatClient("<summary>older context summary</summary>");
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-compact");

        for (var i = 0; i < 4; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"turn {i} " + new string('u', 1200))]));
        }

        var subscription = CollectThreadEventsAsync(
            service,
            thread.Id,
            events => events.Any(e => IsSystemEvent(e, "compacted"))
                && events.Any(IsManualCompactionNotice));
        var result = await service.CompactThreadAsync(thread.Id);
        Assert.True(result.Outcome == "partial", result.Message ?? result.Outcome);
        var events = await subscription;

        Assert.NotNull(result.ContextUsage);
        var resultUsage = result.ContextUsage!;
        Assert.True(resultUsage.Tokens > 0);
        var compactingEvent = Assert.Single(
            events.Select(e => e.SystemEventPayload),
            payload => payload?.Kind == "compacting");
        Assert.Null(compactingEvent!.ContextUsage);
        Assert.Contains(events, e => IsSystemEvent(e, "compacted"));
        Assert.Contains(events, IsManualCompactionNotice);
        var compactedEvent = Assert.Single(
            events.Select(e => e.SystemEventPayload),
            payload => payload?.Kind == "compacted");
        Assert.NotNull(compactedEvent);
        Assert.NotNull(compactedEvent!.ContextUsage);
        var compactedUsage = compactedEvent.ContextUsage!;
        Assert.Equal(resultUsage.Tokens, compactedUsage.Tokens);
        Assert.Equal(resultUsage.PercentLeft, compactedUsage.PercentLeft);
        Assert.Null(new ThreadStore(_tempDir).LoadContextUsageAnchor(thread.Id));

        var reloaded = await service.GetThreadAsync(thread.Id);
        var notice = reloaded.Turns
            .SelectMany(t => t.Items)
            .Select(i => i.Payload)
            .OfType<SystemNoticePayload>()
            .Single(p => p.Kind == "compacted" && p.Trigger == "manual");
        Assert.Equal("partial", notice.Mode);
        Assert.Equal(resultUsage.Tokens, notice.TokensAfter);

        var wireJson = JsonSerializer.Serialize(reloaded.ToWire(includeTurns: true), SessionWireJsonOptions.Default);
        Assert.DoesNotContain("replacementHistory", wireJson, StringComparison.Ordinal);
        Assert.DoesNotContain("contextCompacted", wireJson, StringComparison.Ordinal);

        var rolloutJson = await File.ReadAllTextAsync(Path.Combine(
            _tempDir,
            "threads",
            "active",
            $"{thread.Id}.jsonl"));
        Assert.Contains(RolloutKinds.ContextCompacted, rolloutJson, StringComparison.Ordinal);
        Assert.Contains("replacementHistory", rolloutJson, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CompactThreadAsync_RestoresLoadedSkillsOnEveryCompactionAndAfterResume()
    {
        var skillDirectory = Directory.CreateDirectory(Path.Combine(_tempDir, "skills", "demo")).FullName;
        File.WriteAllText(
            Path.Combine(skillDirectory, "SKILL.md"),
            "---\nname: demo\ndescription: Demo skill\n---\nDEMO_GUIDELINE " + new string('g', 40_000) + " DEMO_END");
        var threadId = "";
        for (var round = 0; round < 2; round++)
        {
            var mainChat = new SkillLoadingChatClient(loadSkill: round == 0);
            var policies = new ThreadToolDispatchPolicyRegistry();
            await using var agentFactory = CreateAgentFactory(
                new SummaryChatClient("<summary>older context summary</summary>"),
                toolProviders: [new SkillToolSource(new SkillsLoader(_tempDir))],
                chatClient: mainChat,
                toolDispatcher: new ToolDispatcher(policyEvaluator: policies));
            var service = new SessionService(agentFactory, null, new SessionPersistenceService(new ThreadStore(_tempDir)),
                new SessionGate(), toolDispatchPolicyRegistry: policies);
            if (round == 0)
                threadId = (await service.CreateThreadAsync(MakeIdentity())).Id;
            else
                await service.ResumeThreadAsync(threadId);

            for (var i = 0; i < 4; i++)
                await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent($"turn {i} " + new string('u', 1200))]));
            Assert.Equal("partial", (await service.CompactThreadAsync(threadId)).Outcome);
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("continue")]));

            var restored = Assert.Single(mainChat.LastMessages, message => message.Text.Contains("DEMO_GUIDELINE"));
            Assert.Contains(skillDirectory, restored.Text);
            Assert.DoesNotContain("DEMO_END", restored.Text);
        }
    }

    [Theory]
    [InlineData("denied")]
    [InlineData("disabled later")]
    [InlineData("denied later")]
    public async Task CompactThreadAsync_LeavesOutSkillsThatWereDeniedOrDisabled(string scenario)
    {
        var denied = scenario == "denied";
        var denyDemo = new ThreadConfiguration { SkillsPolicy = new ThreadSkillsPolicy { Deny = ["demo"] } };
        var skillDirectory = Directory.CreateDirectory(Path.Combine(_tempDir, "skills", "demo")).FullName;
        File.WriteAllText(
            Path.Combine(skillDirectory, "SKILL.md"),
            "---\nname: demo\ndescription: Demo skill\n---\nDEMO_GUIDELINE");
        var mainChat = new SkillLoadingChatClient(loadSkill: true);
        var policies = new ThreadToolDispatchPolicyRegistry();
        await using var agentFactory = CreateAgentFactory(
            new SummaryChatClient("<summary>older context summary</summary>"),
            toolProviders: [new SkillToolSource(new SkillsLoader(_tempDir))],
            chatClient: mainChat,
            toolDispatcher: new ToolDispatcher(policyEvaluator: policies));
        var service = new SessionService(agentFactory, null, new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(), toolDispatchPolicyRegistry: policies);
        var thread = await service.CreateThreadAsync(MakeIdentity(), denied ? denyDemo : null);

        for (var i = 0; i < 4; i++)
            await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent($"turn {i} " + new string('u', 1200))]));
        Assert.Equal(!denied, mainChat.LastMessages.SelectMany(message => message.Contents).OfType<FunctionResultContent>()
            .Any(result => $"{result.Result}".Contains("DEMO_GUIDELINE")));
        if (scenario == "disabled later")
            agentFactory.RuntimeContext.SkillsLoader.SetDisabledSkills(["demo"]);
        else if (scenario == "denied later")
            await service.UpdateThreadConfigurationAsync(thread.Id, denyDemo);
        Assert.Equal("partial", (await service.CompactThreadAsync(thread.Id)).Outcome);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("continue")]));

        Assert.DoesNotContain(mainChat.LastMessages, message => message.Text.Contains("DEMO_GUIDELINE"));
    }

    [Fact]
    public void LoadedNames_IgnoresAnotherTurnsResultWithTheSameCallId()
    {
        SessionItem Item(string turnId, object payload) => new() { TurnId = turnId, Payload = payload };
        ToolCallPayload SkillView(string name) =>
            new() { CallId = "call_0", ToolName = "SkillView", Arguments = new() { ["name"] = name } };

        Assert.Equal(["loaded"], InvokedSkillsReminder.LoadedNames([
            Item("turn_1", SkillView("failed")),
            Item("turn_1", new ToolResultPayload { CallId = "call_0", Success = false }),
            Item("turn_2", SkillView("loaded")),
            Item("turn_2", new ToolResultPayload { CallId = "call_0", Success = true })
        ]));
    }

    [Fact]
    public async Task CompactThreadAsync_UsesLifecycleIdentityAndAdvancesWindowForNextTurn()
    {
        var mainChat = new IdentityCapturingChatClient("ok", supportsStreaming: true);
        var summaryChat = new IdentityCapturingChatClient(
            "<summary>older context summary</summary>",
            supportsStreaming: false);
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(
            MakeIdentity(),
            threadId: "thread-identity-compaction");

        for (var i = 0; i < 4; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"turn {i} " + new string('u', 1200))]));
        }

        var windowBeforeCompaction = Assert.Single(
            mainChat.Identities.Select(identity => identity.ContextWindowId).Distinct());

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        var compactionIdentity = Assert.Single(summaryChat.Identities);
        Assert.Equal(thread.Id, compactionIdentity.CurrentThreadId);
        Assert.Equal(thread.Id, compactionIdentity.RootThreadId);
        Assert.Null(compactionIdentity.TurnId);
        Assert.Equal(ProviderRequestKind.Compaction, compactionIdentity.RequestKind);
        Assert.Equal(windowBeforeCompaction, compactionIdentity.ContextWindowId);

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("after compaction")]));

        var nextTurnIdentity = mainChat.Identities[^1];
        Assert.Equal(thread.Id, nextTurnIdentity.CurrentThreadId);
        Assert.Equal(thread.Id, nextTurnIdentity.RootThreadId);
        Assert.NotNull(nextTurnIdentity.TurnId);
        Assert.Equal(ProviderRequestKind.Turn, nextTurnIdentity.RequestKind);
        Assert.NotEqual(windowBeforeCompaction, nextTurnIdentity.ContextWindowId);
    }

    [Fact]
    public async Task CompactThreadAsync_PreCompactHookCanBlockBeforeSummaryModel()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SequenceSummaryChatClient("<summary>should not run</summary>");
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(
            agentFactory,
            mainChat,
            hookRunner: CreateHookRunner((HookEvent.PreCompact, TestHookCommands.StderrAndExit("compact denied", 2))));
        var thread = await service.CreateThreadAsync(MakeIdentity());
        for (var i = 0; i < 4; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"turn {i} " + new string('u', 1200))]));
        }

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("failed", result.Outcome);
        Assert.Contains("compact denied", result.Message, StringComparison.Ordinal);
        Assert.Empty(summaryChat.Calls);
    }

    [Fact]
    public async Task CompactThreadAsync_RunsPreAndPostCompactHooks()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SummaryChatClient("<summary>older context summary</summary>");
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(
            agentFactory,
            mainChat,
            hookRunner: CreateHookRunner(
                (HookEvent.PreCompact, TestHookCommands.AppendLine("compact-hooks.log", "PreCompact")),
                (HookEvent.PostCompact, TestHookCommands.AppendLine("compact-hooks.log", "PostCompact"))));
        var thread = await service.CreateThreadAsync(MakeIdentity());
        for (var i = 0; i < 4; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"turn {i} " + new string('u', 1200))]));
        }

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        var log = await File.ReadAllLinesAsync(Path.Combine(_tempDir, "compact-hooks.log"));
        Assert.Equal(["PreCompact", "PostCompact"], log);
    }

    [Fact]
    public async Task CompactForkSendCompactAndResume_PreservesCompactedModelHistory()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SequenceSummaryChatClient(
            "<summary>base compacted history</summary>",
            "<summary>fork compacted history</summary>");
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        for (var i = 0; i < 4; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"seed {i} " + new string('u', 1200))]));
        }

        var baseCompact = await service.CompactThreadAsync(thread.Id);
        Assert.Equal("partial", baseCompact.Outcome);
        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("AFTER_COMPACT " + new string('a', 1200))]));
        var fork = await service.ForkThreadAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(
            fork.Id,
            [new TextContent("AFTER_FORK " + new string('f', 1200))]));

        var forkCompact = await service.CompactThreadAsync(fork.Id);
        Assert.Equal("partial", forkCompact.Outcome);

        Assert.True(summaryChat.Calls.Count >= 2);
        var secondCompactRequest = string.Join("\n", summaryChat.Calls[^1].Select(MessageText));
        Assert.True(
            secondCompactRequest.Contains("base compacted history", StringComparison.Ordinal)
            || secondCompactRequest.Contains("AFTER_COMPACT", StringComparison.Ordinal)
            || secondCompactRequest.Contains("AFTER_FORK", StringComparison.Ordinal),
            secondCompactRequest);

        var store = new ThreadStore(_tempDir);
        var session = await store.LoadOrCreateSessionAsync(CreateAgent(), fork.Id);
        var restored = FormatHistory(session);
        Assert.Contains(restored, text => text.Contains("fork compacted history", StringComparison.Ordinal));
    }

    [Fact]
    public async Task CompactThreadAsync_ShortHistoryFallsBackToFullCompaction()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        await using var agentFactory = CreateAgentFactory(
            new SummaryChatClient("<summary>short context summary</summary>"));
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-short");

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("single turn " + new string('u', 1200))]));

        var subscription = CollectThreadEventsAsync(
            service,
            thread.Id,
            events => events.Any(e => IsSystemEvent(e, "compacted"))
                && events.Any(IsManualCompactionNotice));
        var result = await service.CompactThreadAsync(thread.Id);
        Assert.Equal("partial", result.Outcome);
        Assert.Null(result.Message);
        Assert.NotNull(result.ContextUsage);
        var events = await subscription;

        Assert.Contains(events, e => IsSystemEvent(e, "compacting"));
        Assert.Contains(events, e => IsSystemEvent(e, "compacted"));
        Assert.Contains(events, IsManualCompactionNotice);

        var reloaded = await service.GetThreadAsync(thread.Id);
        var notice = reloaded.Turns
            .SelectMany(t => t.Items)
            .Select(i => i.Payload)
            .OfType<SystemNoticePayload>()
            .Single(p => p.Kind == "compacted" && p.Trigger == "manual");
        Assert.Equal("partial", notice.Mode);
        Assert.Equal(result.ContextUsage!.Tokens, notice.TokensAfter);
    }

    [Fact]
    public async Task CompactThreadAsync_WithoutSnapshotDoesNotAdvertiseThreadTools()
    {
        var summaryChat = new SummaryChatClient("<summary>restart summary</summary>");
        await using var agentFactory = CreateAgentFactory(
            summaryChat,
            toolProviders: [new TestToolProvider()]);
        var service = CreateService(agentFactory, new StreamingReplyChatClient("ok"));
        var thread = await service.CreateThreadAsync(
            MakeIdentity(),
            new ThreadConfiguration { ToolAllowList = ["GetStatus"] },
            threadId: "thread-restart-compact");
        var now = DateTimeOffset.UtcNow;
        var turn = new SessionTurn
        {
            Id = "turn_001",
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = now,
            CompletedAt = now
        };
        var userItem = new SessionItem
        {
            Id = "item_001",
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = now,
            CompletedAt = now,
            Payload = new UserMessagePayload { Text = "user " + new string('u', 1200) }
        };
        turn.Input = userItem;
        turn.Items.Add(userItem);
        turn.Items.Add(new SessionItem
        {
            Id = "item_002",
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = now,
            CompletedAt = now,
            Payload = new AgentMessagePayload { Text = "assistant " + new string('a', 1200) }
        });
        thread.Turns.Add(turn);

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        Assert.Empty(summaryChat.Options?.Tools ?? []);
        Assert.Null(summaryChat.Options?.ToolMode);
    }

    [Fact]
    public async Task CompactThreadAsync_InvalidSnapshotUsesFallbackWithoutRebasing()
    {
        var traceStore = new TraceStore();
        var traceCollector = new TraceCollector(traceStore);
        var summaryChat = new SummaryChatClient("<summary>fallback summary</summary>");
        await using var agentFactory = CreateAgentFactory(
            summaryChat,
            traceCollector: traceCollector);
        var service = CreateService(
            agentFactory,
            new StreamingReplyChatClient("ok"),
            traceCollector);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-invalid-snapshot");
        var now = DateTimeOffset.UtcNow;

        for (var i = 0; i < 4; i++)
            AddCompletedTurn(thread, i, now.AddSeconds(i));

        var staleSnapshot = PromptRequestSnapshot.Capture(
            [new ChatMessage(ChatRole.User, "stale prefix that no longer matches")],
            new ChatOptions
            {
                Instructions = "stable base",
                ModelId = "gpt-test"
            },
            providerId: "provider-test",
            mode: "agent",
            threadId: thread.Id,
            turnId: "turn_stale",
            estimatedInputTokens: 1234);
        SetLastPromptRequestSnapshot(service, thread.Id, staleSnapshot);

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        var request = Assert.Single(
            traceStore.GetEvents(thread.Id),
            e => e.Type == TraceEventType.MaintenanceForkRequest);
        using var metadata = JsonDocument.Parse(request.MetadataJson!);
        var root = metadata.RootElement;
        Assert.Equal("legacy", root.GetProperty("mode").GetString());
        Assert.Equal("manual_invalid", root.GetProperty("snapshotSource").GetString());
        Assert.Equal("history_prefix_mismatch", root.GetProperty("snapshotInvalidReason").GetString());
        Assert.Equal("history_prefix_mismatch:0", root.GetProperty("selectionReason").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("turnId").ValueKind);
    }

    [Fact]
    public async Task CompactThreadAsync_TwoTurnsWithHighPersistedUsage_CompactsWithPartialWireOutcome()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SummaryChatClient("<summary>large context summary</summary>");
        await using var agentFactory = CreateAgentFactory(
            summaryChat,
            compaction =>
            {
                compaction.ContextWindow = 256_000;
                compaction.KeepRecentMinTokens = 10_000;
                compaction.KeepRecentMinGroups = 3;
                compaction.KeepRecentMaxTokens = 40_000;
            });
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-two-turn-high-context");

        for (var i = 0; i < 2; i++)
        {
            await DrainAsync(service.SubmitInputAsync(
                thread.Id,
                [new TextContent($"turn {i} " + new string('u', 1200))]));
        }

        var store = new ThreadStore(_tempDir);
        await store.SaveContextUsageTokensAsync(thread.Id, 190_000);

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        Assert.NotNull(result.ContextUsage);
        Assert.True(result.ContextUsage!.Tokens < 190_000);
        Assert.True(result.ContextUsage.Tokens < 50_000);

        var reloaded = await service.GetThreadAsync(thread.Id);
        var notice = reloaded.Turns
            .SelectMany(t => t.Items)
            .Select(i => i.Payload)
            .OfType<SystemNoticePayload>()
            .Single(p => p.Kind == "compacted" && p.Trigger == "manual");
        Assert.Equal("partial", notice.Mode);
        Assert.Equal(result.ContextUsage.Tokens, notice.TokensAfter);
    }

    [Fact]
    public async Task CompactThreadAsync_Success_ReleasesStableContextPages()
    {
        Directory.CreateDirectory(Path.Combine(_tempDir, ".git"));
        var agentsPath = Path.Combine(_tempDir, "AGENTS.md");
        File.WriteAllText(agentsPath, "agents-v1");
        var manager = new ContextPageManager();
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new SummaryChatClient("<summary>older context summary</summary>");
        var traceStore = new TraceStore();
        var traceCollector = new TraceCollector(traceStore);
        await using var agentFactory = CreateAgentFactory(summaryChat, contextPageManager: manager);
        var service = CreateService(agentFactory, mainChat, traceCollector);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-context-pages");
        var key = new ContextPageKey("test", "page", "variant");
        var pageValue = "page-v1";

        Assert.Equal(
            "page-v1",
            manager.GetOrAdd(thread.Id, key, ContextPageLifecycle.StableUntilCompaction, () => pageValue).Content);

        pageValue = "page-v2";

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("turn 0 " + new string('u', 1200))]));
        Assert.Single(mainChat.Calls[^1], AgentInstructionsHistory.IsInstructions);

        File.WriteAllText(agentsPath, "agents-v2");

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        Assert.DoesNotContain(summaryChat.Calls.SelectMany(static call => call), AgentInstructionsHistory.IsInstructions);
        Assert.Equal(
            "page-v2",
            manager.GetOrAdd(thread.Id, key, ContextPageLifecycle.StableUntilCompaction, () => pageValue).Content);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after compaction")]));
        var instructions = Assert.Single(mainChat.Calls[^1], AgentInstructionsHistory.IsInstructions);
        Assert.Contains("agents-v2", instructions.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("agents-v1", instructions.Text, StringComparison.Ordinal);
        var instructionTraces = traceStore.GetEvents(thread.Id)
            .Where(evt => evt.Type == TraceEventType.AgentInstructions)
            .ToList();
        Assert.Equal(2, instructionTraces.Count);
        Assert.Contains("agents-v1", instructionTraces[0].Content, StringComparison.Ordinal);
        Assert.Contains("agents-v2", instructionTraces[1].Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CancelThreadMaintenanceAsync_CancelsManualCompactionWithoutNoticeAndDrainsQueue()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new BlockingSummaryChatClient();
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-cancel-compact");

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("turn 0 " + new string('u', 1200))]));

        var subscription = CollectThreadEventsAsync(
            service,
            thread.Id,
            events => events.Any(e => IsSystemEvent(e, "compactCancelled")));
        var compactTask = service.CompactThreadAsync(thread.Id);

        await summaryChat.Started.WaitAsync(TimeSpan.FromSeconds(5));
        var runtimeDuringMaintenance = service.GetThreadRuntimeSnapshot(await service.GetThreadAsync(thread.Id));
        Assert.True(runtimeDuringMaintenance.Busy);
        Assert.Equal("compacting", runtimeDuringMaintenance.MaintenanceKind);

        await service.EnqueueTurnInputAsync(thread.Id, [new TextContent("run after cancelled compaction")]);

        await service.CancelThreadMaintenanceAsync(thread.Id);
        var result = await compactTask;
        var events = await subscription;

        Assert.Equal("cancelled", result.Outcome);
        Assert.Contains(events, e => IsSystemEvent(e, "compacting"));
        Assert.Contains(events, e => IsSystemEvent(e, "compactCancelled"));
        Assert.DoesNotContain(events, IsManualCompactionNotice);

        await WaitUntilAsync(() =>
            thread.TurnCount >= 2
            && thread.Turns[^1].Status == TurnStatus.Completed
            && thread.QueuedInputs.Count == 0);

        var reloaded = await service.GetThreadAsync(thread.Id);
        var runtimeAfterMaintenance = service.GetThreadRuntimeSnapshot(reloaded);
        Assert.Null(runtimeAfterMaintenance.MaintenanceKind);
        Assert.DoesNotContain(
            (await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending).ToListAsync())
            .SelectMany(turn => turn.Items),
            item => item.Payload is SystemNoticePayload { Kind: "compacted", Trigger: "manual" });
    }

    [Fact]
    public async Task CancelledManualCompaction_DrainsQueuedInputsInReorderedOrder()
    {
        var mainChat = new StreamingReplyChatClient("ok");
        var summaryChat = new BlockingSummaryChatClient();
        await using var agentFactory = CreateAgentFactory(summaryChat);
        var service = CreateService(agentFactory, mainChat);
        var thread = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-reorder-queue");

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn 0 " + new string('u', 1200))]));
        var compactTask = service.CompactThreadAsync(thread.Id);
        await summaryChat.Started.WaitAsync(TimeSpan.FromSeconds(5));

        var second = await service.EnqueueTurnInputAsync(thread.Id, [new TextContent("second")]);
        var third = await service.EnqueueTurnInputAsync(thread.Id, [new TextContent("third")]);
        await service.ReorderQueuedTurnInputsAsync(thread.Id, [third.Id, second.Id]);

        await service.CancelThreadMaintenanceAsync(thread.Id);
        await compactTask;

        await WaitUntilAsync(() =>
            thread.TurnCount >= 3
            && thread.Turns.All(turn => turn.Status == TurnStatus.Completed)
            && thread.QueuedInputs.Count == 0);

        var turns = await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending).ToListAsync();
        Assert.Equal(
            ["third", "second"],
            turns.Skip(1).Take(2).Select(turn => turn.Input?.AsUserMessage?.Text ?? string.Empty).ToArray());
    }

    [Fact]
    public async Task CompactThreadAsync_RejectsEmptyClientManagedAndActiveThreads()
    {
        var mainChat = new BlockingChatClient();
        await using var agentFactory = CreateAgentFactory(new SummaryChatClient("<summary>unused</summary>"));
        var service = CreateService(agentFactory, mainChat);

        var empty = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-empty");
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.CompactThreadAsync(empty.Id));

        var clientManaged = await service.CreateThreadAsync(
            MakeIdentity(),
            historyMode: HistoryMode.Client,
            threadId: "thread-client");
        clientManaged.Turns.Add(new SessionTurn
        {
            Id = "turn_001",
            ThreadId = clientManaged.Id,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow
        });
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.CompactThreadAsync(clientManaged.Id));

        var running = await service.CreateThreadAsync(MakeIdentity(), threadId: "thread-running");
        _ = Task.Run(async () =>
        {
            await foreach (var _ in service.SubmitInputAsync(running.Id, [new TextContent("keep running")]))
            {
            }
        });
        await WaitUntilAsync(() => running.Turns.Any(t => t.Status == TurnStatus.Running));

        await Assert.ThrowsAsync<InvalidOperationException>(() => service.CompactThreadAsync(running.Id));
        mainChat.Release();
    }

    private SessionService CreateService(
        AgentFactory agentFactory,
        IChatClient mainChatClient,
        TraceCollector? traceCollector = null,
        HookRunner? hookRunner = null)
    {
        var defaultAgent = mainChatClient.AsAIAgent();
        return new SessionService(
            agentFactory,
            defaultAgent,
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            hookRunner: hookRunner,
            traceCollector: traceCollector);
    }

    private HookRunner CreateHookRunner(params (HookEvent Event, string Command)[] hooks)
    {
        var config = new HooksFileConfig();
        foreach (var group in hooks.GroupBy(hook => hook.Event))
        {
            config.Hooks[group.Key.ToString()] =
            [
                new HookMatcherGroup
                {
                    Hooks =
                    [
                        ..group.Select(hook => new HookEntry
                        {
                            Type = "command",
                            Command = hook.Command,
                            Shell = TestHookCommands.Shell,
                            Timeout = 10
                        })
                    ]
                }
            ];
        }

        return new HookRunner(config, _tempDir);
    }

    private AgentFactory CreateAgentFactory(
        IChatClient compactionChatClient,
        Action<CompactionConfig>? configureCompaction = null,
        IContextPageManager? contextPageManager = null,
        IReadOnlyList<IToolSource>? toolProviders = null,
        TraceCollector? traceCollector = null,
        IChatClient? chatClient = null,
        IToolDispatcher? toolDispatcher = null)
    {
        var compaction = new CompactionConfig
        {
            ContextWindow = 200_000,
            SummaryReserveTokens = 20_000,
            AutoCompactBufferTokens = 13_000,
            WarningBufferTokens = 20_000,
            ErrorBufferTokens = 10_000,
            KeepRecentMinTokens = 1,
            KeepRecentMinGroups = 1,
            KeepRecentMaxTokens = 1_000,
            MicrocompactEnabled = false
        };
        configureCompaction?.Invoke(compaction);
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Compaction = compaction;
        return new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new AutoApproveApprovalService(),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            toolSources: toolProviders ?? Array.Empty<IToolSource>(),
            traceCollector: traceCollector,
            compactionChatClient: compactionChatClient,
            contextPageManager: contextPageManager,
            chatClient: chatClient,
            toolDispatcher: toolDispatcher);
    }

    private SessionIdentity MakeIdentity() => new()
    {
        WorkspacePath = _tempDir,
        ChannelName = "desktop",
        UserId = "user"
    };

    private static async Task DrainAsync(IAsyncEnumerable<SessionEvent> events)
    {
        await foreach (var _ in events)
        {
        }
    }

    private static async Task<List<SessionEvent>> CollectThreadEventsAsync(
        ISessionService service,
        string threadId,
        Func<List<SessionEvent>, bool> done,
        CancellationToken ct = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        var collected = new List<SessionEvent>();
        await foreach (var evt in service.SubscribeThreadAsync(threadId, timeout.Token))
        {
            collected.Add(evt);
            if (done(collected))
                break;
        }

        return collected;
    }

    private static bool IsSystemEvent(SessionEvent evt, string kind) =>
        evt.EventType == SessionEventType.SystemEvent
        && evt.Payload is SystemEventPayload payload
        && payload.Kind == kind;

    private static bool IsManualCompactionNotice(SessionEvent evt) =>
        evt.EventType == SessionEventType.ItemCompleted
        && evt.Payload is SessionItem { Payload: SystemNoticePayload { Kind: "compacted", Trigger: "manual" } };

    private static ChatClientAgent CreateAgent() =>
        new StreamingReplyChatClient("unused").AsAIAgent();

    private static List<string> FormatHistory(List<ChatMessage> session)
    {
        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));

        return chatHistory.Select(message => $"{message.Role}:{MessageText(message)}").ToList();
    }

    private static string MessageText(ChatMessage message) =>
        string.Concat(message.Contents.Select(content => content switch
        {
            TextContent text => text.Text,
            FunctionCallContent call => $"function_call:{call.Name}:{call.CallId}",
            FunctionResultContent result => $"function_result:{result.CallId}:{result.Result}",
            _ => content.ToString() ?? string.Empty
        }));

    private static void AddCompletedTurn(SessionThread thread, int index, DateTimeOffset timestamp)
    {
        var turn = new SessionTurn
        {
            Id = $"turn_{index + 1:000}",
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = timestamp,
            CompletedAt = timestamp
        };
        var userItem = new SessionItem
        {
            Id = $"item_{index + 1:000}_user",
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = timestamp,
            CompletedAt = timestamp,
            Payload = new UserMessagePayload { Text = $"user {index} " + new string('u', 1200) }
        };
        turn.Input = userItem;
        turn.Items.Add(userItem);
        turn.Items.Add(new SessionItem
        {
            Id = $"item_{index + 1:000}_agent",
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = timestamp,
            CompletedAt = timestamp,
            Payload = new AgentMessagePayload { Text = $"assistant {index} " + new string('a', 1200) }
        });
        thread.Turns.Add(turn);
    }

    private static void SetLastPromptRequestSnapshot(
        SessionService service,
        string threadId,
        PromptRequestSnapshot snapshot)
    {
        var runtime = service.DebugGetRuntime(threadId);
        Assert.NotNull(runtime);
        runtime!.LastPromptRequest = snapshot;
    }

    private static async Task WaitUntilAsync(Func<bool> predicate)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        while (!predicate())
        {
            cts.Token.ThrowIfCancellationRequested();
            await Task.Delay(20, cts.Token);
        }
    }

    private sealed class StreamingReplyChatClient(string responseText) : IChatClient
    {
        public List<IReadOnlyList<ChatMessage>> Calls { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Calls.Add(messages.Select(static message => message.Clone()).ToList());
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseText)));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            Calls.Add(messages.Select(static message => message.Clone()).ToList());
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent(responseText)]);
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }

    private sealed class SummaryChatClient(string responseText) : IChatClient
    {
        public ChatOptions? Options { get; private set; }
        public List<IReadOnlyList<ChatMessage>> Calls { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Options = options;
            Calls.Add(messages.Select(static message => message.Clone()).ToList());
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseText)));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }

    private sealed class IdentityCapturingChatClient(
        string responseText,
        bool supportsStreaming) : IChatClient
    {
        public List<ProviderConversationIdentity> Identities { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            CaptureIdentity();
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseText)));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            if (!supportsStreaming)
                throw new NotSupportedException();

            CaptureIdentity();
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent(responseText)]);
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }

        private void CaptureIdentity()
        {
            var identity = ProviderRequestContextScope.Current?.CurrentIdentity;
            Assert.NotNull(identity);
            Identities.Add(identity);
        }
    }

    private sealed class SequenceSummaryChatClient(params string[] responseTexts) : IChatClient
    {
        private int _callIndex;

        public List<IReadOnlyList<ChatMessage>> Calls { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Calls.Add(messages.ToList());
            var responseText = responseTexts[Math.Min(_callIndex, responseTexts.Length - 1)];
            _callIndex++;
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseText)));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }

    private sealed class BlockingSummaryChatClient : IChatClient
    {
        private readonly TaskCompletionSource _started = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task Started => _started.Task;

        public ChatOptions? Options { get; private set; }

        public async Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Options = options;
            _started.TrySetResult();
            await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken);
            return new ChatResponse(new ChatMessage(ChatRole.Assistant, "<summary>cancelled</summary>"));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }

    private sealed class SkillToolSource(SkillsLoader skills) : AIFunctionToolSource
    {
        public override string SourceId => "test-skills";

        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
        {
            yield return AIFunctionFactory.Create(new SkillViewTool(skills).SkillView);
        }
    }

    private sealed class SkillLoadingChatClient(bool loadSkill) : IChatClient
    {
        private bool _loadSkill = loadSkill;

        public IReadOnlyList<ChatMessage> LastMessages { get; private set; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            LastMessages = messages.ToArray();
            var load = _loadSkill;
            _loadSkill = false;
            yield return new ChatResponseUpdate(ChatRole.Assistant, [load
                ? new FunctionCallContent("call-1", "SkillView", new Dictionary<string, object?> { ["name"] = "demo" })
                : new TextContent("ok")]);
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }

    private sealed class TestToolProvider : AIFunctionToolSource
    {
        public override string SourceId => "test-status";

        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
        {
            yield return AIFunctionFactory.Create(() => "tool ok", name: "GetStatus", description: "Get status.");
        }
    }

    private sealed class BlockingChatClient : IChatClient
    {
        private readonly TaskCompletionSource _gate = new();

        public void Release() => _gate.TrySetResult();

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "ok")));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            using var registration = cancellationToken.Register(() => _gate.TrySetCanceled(cancellationToken));
            await _gate.Task;
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")]);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() => _gate.TrySetCanceled();
    }
}
