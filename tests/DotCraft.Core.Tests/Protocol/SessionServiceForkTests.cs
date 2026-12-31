using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Persistence;
using DotCraft.Protocol;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using Microsoft.Extensions.AI;
using SessionIdentity = DotCraft.Sessions.SessionIdentity;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using AgentMessagePayload = DotCraft.Sessions.AgentMessagePayload;
using SystemNoticePayload = DotCraft.Sessions.SystemNoticePayload;
using ToolCallPayload = DotCraft.Sessions.ToolCallPayload;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;
using DotCraft.Tools;
using DotCraft.Tracing;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceForkTests : IDisposable
{
    private readonly string _tempDir;
    private readonly ThreadStore _store;
    private readonly SessionPersistenceService _persistence;

    public SessionServiceForkTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "SSFork_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);
        _store = new ThreadStore(_tempDir);
        _persistence = new SessionPersistenceService(_store);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch { }
    }

    [Fact]
    public async Task ForkThreadAsync_CopiesHistoryAndPersistsLineage()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity(), displayName: "Source");
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        AddCompletedTurn(source, "turn_002", "second", "answer two");

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions { DisplayName = "Branch" });

        Assert.NotEqual(source.Id, fork.Id);
        Assert.Equal(source.Id, fork.ForkedFromId);
        Assert.Equal("Branch", fork.DisplayName);
        Assert.Empty(fork.QueuedInputs);
        Assert.Equal(2, fork.TurnCount);
        AssertForkBoundaryNotice(fork.Turns[^1].Items[^1], source.Id);

        var loaded = await _store.LoadThreadAsync(fork.Id);
        Assert.NotNull(loaded);
        Assert.Equal(source.Id, loaded!.ForkedFromId);
        Assert.Equal(2, loaded.Turns.Count);
        Assert.All(loaded.Turns, turn => Assert.Equal(fork.Id, turn.ThreadId));
        Assert.Equal("second", Assert.IsType<UserMessagePayload>(loaded.Turns[1].Input!.Payload).Text);
        AssertForkBoundaryNotice(loaded.Turns[^1].Items[^1], source.Id);

        var indexed = Assert.Single(await _store.LoadIndexAsync(), summary => summary.Id == fork.Id);
        Assert.Equal(source.Id, indexed.ForkedFromId);
    }

    [Fact]
    public async Task ForkThreadAsync_DefaultDisplayNameUsesSourceNameOrFirstRetainedUserMessage()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var named = await service.CreateThreadAsync(MakeIdentity(), displayName: "Research worktree handoff");
        AddCompletedTurn(named, "turn_001", "first", "answer one");
        var unnamed = await service.CreateThreadAsync(MakeIdentity());
        const string firstUserMessage = "Review the worktree handoff behavior and draft the implementation plan";
        AddCompletedTurn(unnamed, "turn_001", firstUserMessage, "answer one");

        var namedFork = await service.ForkThreadAsync(named.Id);
        var unnamedFork = await service.ForkThreadAsync(unnamed.Id);

        Assert.Equal("Research worktree handoff", namedFork.DisplayName);
        Assert.Equal("Research worktree handoff", (await _store.LoadThreadAsync(namedFork.Id))?.DisplayName);
        var indexed = Assert.Single(await _store.LoadIndexAsync(), summary => summary.Id == namedFork.Id);
        Assert.Equal("Research worktree handoff", indexed.DisplayName);
        var expected = firstUserMessage[..50] + "...";
        Assert.Equal(expected, unnamedFork.DisplayName);
        Assert.Equal(expected, (await _store.LoadThreadAsync(unnamedFork.Id))?.DisplayName);
    }

    [Fact]
    public async Task ForkThreadAsync_ItemForkPoint_TruncatesAndCancelsPartialTurn()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");

        var fork = await service.ForkThreadAsync(
            source.Id,
            new ThreadForkOptions
            {
                ForkPoint = new ThreadForkPoint
                {
                    TurnId = "turn_001",
                    ItemId = "turn_001_user",
                    Position = ThreadForkPositions.After
                }
            });

        var turn = Assert.Single(fork.Turns);
        Assert.Equal(TurnStatus.Cancelled, turn.Status);
        Assert.Equal(2, turn.Items.Count);
        Assert.Equal("first", Assert.IsType<UserMessagePayload>(turn.Input!.Payload).Text);
        AssertForkBoundaryNotice(turn.Items[^1], source.Id);
        Assert.Contains("partial", turn.Error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task ForkThreadAsync_FromCompactedSource_PersistsForkCheckpointSessionAndUsesCompactedHistory()
    {
        var chatClient = new RecordingChatClient("fork answer");
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory, chatClient);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "RAW_BEFORE_COMPACT", "raw answer");
        AddCompletedTurn(source, "turn_002", "covered raw request", "covered raw answer");
        AddCompletedTurn(source, "turn_003", "AFTER_COMPACT", "after answer");
        await _store.SaveThreadAsync(source);
        var replacementHistory = new[]
        {
            new ChatMessage(ChatRole.User, "COMPACTED_SUMMARY"),
            new ChatMessage(ChatRole.Assistant, "summary answer")
        };
        await _store.AppendCompactionCheckpointAsync(
            source.Id,
            "turn_002",
            replacementHistory,
            "manual",
            "partial",
            tokensBefore: 10_000,
            tokensAfter: 100);

        var fork = await service.ForkThreadAsync(source.Id);

        var checkpoints = await _store.LoadCompactionCheckpointsAsync(fork.Id);
        var checkpoint = Assert.Single(checkpoints);
        Assert.Equal(fork.Id, checkpoint.ThreadId);
        Assert.Equal("turn_002", checkpoint.CoveredThroughTurnId);
        Assert.Equal("fork", checkpoint.Trigger);
        Assert.Equal("partial", checkpoint.Mode);
        var usage = _store.LoadContextUsageSnapshot(fork.Id);
        Assert.NotNull(usage);
        Assert.True(usage!.Tokens > 0);
        Assert.Equal("compacted_estimate", usage.Source);
        Assert.True(usage.IsEstimate);

        var session = await _store.LoadOrCreateSessionAsync(CreateAgent(), fork.Id);
        Assert.Equal(
            [
                "user:COMPACTED_SUMMARY",
                "assistant:summary answer",
                "user:AFTER_COMPACT",
                "assistant:after answer"
            ],
            FormatHistory(session));

        await DrainAsync(service.SubmitInputAsync(fork.Id, [new TextContent("FOLLOW_UP")]));
        var requestText = string.Join("\n", chatClient.LastMessages.Select(MessageText));
        Assert.Contains("COMPACTED_SUMMARY", requestText, StringComparison.Ordinal);
        Assert.Contains("AFTER_COMPACT", requestText, StringComparison.Ordinal);
        Assert.Contains("FOLLOW_UP", requestText, StringComparison.Ordinal);
        Assert.DoesNotContain("RAW_BEFORE_COMPACT", requestText, StringComparison.Ordinal);
        Assert.DoesNotContain("covered raw request", requestText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ForkThreadAsync_ItemForkPointInsideCheckpointCoveredTurn_DoesNotRebaseCheckpoint()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        AddCompletedTurn(source, "turn_002", "covered raw request", "covered raw answer");
        await _store.SaveThreadAsync(source);
        await _store.AppendCompactionCheckpointAsync(
            source.Id,
            "turn_002",
            [new ChatMessage(ChatRole.User, "COMPACTED_SUMMARY")],
            "manual",
            "partial",
            tokensBefore: 10_000,
            tokensAfter: 100);

        var fork = await service.ForkThreadAsync(
            source.Id,
            new ThreadForkOptions
            {
                ForkPoint = new ThreadForkPoint
                {
                    TurnId = "turn_002",
                    ItemId = "turn_002_user",
                    Position = ThreadForkPositions.After
                }
            });

        Assert.Empty(await _store.LoadCompactionCheckpointsAsync(fork.Id));
        var usage = _store.LoadContextUsageSnapshot(fork.Id);
        Assert.NotNull(usage);
        Assert.Equal("history_estimate", usage!.Source);
        Assert.True(usage.IsEstimate);
        var session = await _store.LoadOrCreateSessionAsync(CreateAgent(), fork.Id);
        Assert.Equal(
            [
                "user:first",
                "assistant:answer one",
                "user:covered raw request"
            ],
            FormatHistory(session));
    }

    [Fact]
    public async Task ForkThreadAsync_EphemeralFork_IsCachedButNotPersistedOrListed()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var identity = MakeIdentity();
        var source = await service.CreateThreadAsync(identity);
        AddCompletedTurn(source, "turn_001", "first", "answer one");

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions { Ephemeral = true });

        Assert.True(fork.Ephemeral);
        Assert.Same(fork, await service.GetThreadAsync(fork.Id));
        Assert.Null(await _store.LoadThreadAsync(fork.Id));
        var listed = await service.FindThreadsAsync(identity);
        Assert.DoesNotContain(listed, summary => summary.Id == fork.Id);
    }

    [Fact]
    public async Task CreateThreadAsync_Ephemeral_RunsTurnsWithoutPersistingOrListing()
    {
        var chatClient = new RecordingChatClient("first answer");
        await using var agentFactory = CreateAgentFactory(chatClient);
        var service = CreateService(agentFactory);
        var identity = MakeIdentity();

        var thread = await service.CreateThreadAsync(identity, ephemeral: true);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first question")]));
        chatClient.ResponseText = "second answer";
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("second question")]));

        var secondRequest = chatClient.Requests.Last(messages => messages.Any(message => MessageText(message).Contains("second question")));
        Assert.Contains(secondRequest, message => MessageText(message).Contains("first answer"));
        Assert.Equal(2, (await service.GetThreadAsync(thread.Id)).Turns.Count);
        Assert.True(service.IsHiddenThread(thread.Id));
        Assert.DoesNotContain(await service.FindThreadsAsync(identity), summary => summary.Id == thread.Id);
        Assert.Null(await _store.LoadThreadAsync(thread.Id));
        var threadsDirectory = Path.Combine(_tempDir, "threads");
        Assert.False(Directory.Exists(threadsDirectory) && Directory.EnumerateFiles(threadsDirectory, "*", SearchOption.AllDirectories).Any());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("after")]
    public async Task ForkThreadAsync_PromptSuggestionSharesCacheRouteAndToolRole(string? position)
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = position == null
                ? new ThreadForkPoint { TurnId = "turn_001" }
                : new ThreadForkPoint { TurnId = "turn_001", Position = position }
        });

        var parentIdentity = ThreadConversationIdentity.Create(source, source.Turns[^1], "window", ProviderRequestKind.Turn);
        var forkIdentity = ThreadConversationIdentity.Create(fork, fork.Turns[^1], "window", ProviderRequestKind.Turn);
        Assert.Equal(parentIdentity.RootThreadId, forkIdentity.RootThreadId);
        Assert.NotEqual(parentIdentity.CurrentThreadId, forkIdentity.CurrentThreadId);
        Assert.Equal(ToolPlanningThreadClassifier.Classify(source), ToolPlanningThreadClassifier.Classify(fork));
        Assert.True(ThreadVisibility.IsInternal(fork));
        Assert.Equal(source.Configuration?.Model, fork.Configuration?.Model);
        Assert.Equal(source.Configuration?.ProviderId, fork.Configuration?.ProviderId);
    }

    [Fact]
    public void CloningLongHistory_DoesNotAllocateASecondFullCopyOfTheText()
    {
        var source = new SessionThread { Id = "thread_source" };
        var text = new string('x', 48 * 1024);
        for (var i = 1; i <= 24; i++)
            AddCompletedTurn(source, $"turn_{i:000}", "question", text);

        ForkTurnCloner.Clone([source.Turns[0]]);
        var before = GC.GetAllocatedBytesForCurrentThread();
        var copies = ForkTurnCloner.Clone(source.Turns);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        var textBytes = (long)text.Length * sizeof(char) * source.Turns.Count;
        Assert.True(allocated < 2 * textBytes, $"Allocated {allocated} bytes for {textBytes} bytes of text");
        Assert.Equal(source.Turns.Count, copies.Count);
        Assert.All(copies, turn => Assert.Equal(text, turn.Items[1].AsAgentMessage!.Text));
    }

    [Fact]
    public async Task ForkThreadAsync_EphemeralForkIsolatesPayloadsAcrossDifferentTurnSizes()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        var arguments = new JsonObject { ["path"] = "original" };
        AddCompletedTurn(source, "turn_001", "first", "done");
        source.Turns[0].Items.Insert(1, new SessionItem
        {
            Id = "item_002", TurnId = "turn_001", Type = ItemType.ToolCall, Status = ItemStatus.Completed,
            Payload = new ToolCallPayload
            {
                CallId = "call_1", ToolName = "Read", ProviderFlatName = "Read", Arguments = arguments
            }
        });
        var text = new string('x', 128 * 1024) + "\r\n中文";
        AddCompletedTurn(source, "turn_002", "second", text);
        AddCompletedTurn(source, "turn_003", "third", "end");

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            ForkPoint = new ThreadForkPoint { TurnId = "turn_003", Position = "after" }
        });

        var copied = fork.Turns[0].Items[1].AsToolCall!.Arguments!;
        Assert.Equal("original", copied["path"]!.GetValue<string>());
        copied["path"] = "changed";
        Assert.Equal("original", arguments["path"]!.GetValue<string>());
        Assert.Equal(text, fork.Turns[1].Items[1].AsAgentMessage!.Text);
        Assert.Equal("end", fork.Turns[2].Items[1].AsAgentMessage!.Text);
    }

    [Fact]
    public async Task ForkThreadAsync_PromptSuggestionOmitsHistoricalUiItemsAndKeepsBoundaryAnchor()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "done");
        AddCompletedTurn(source, "turn_002", "second", new string('x', 64 * 1024));
        AddCompletedTurn(source, "turn_003", "third", "end");

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = new ThreadForkPoint { TurnId = "turn_003", Position = "after" }
        });

        var anchor = Assert.Single(fork.Turns);
        Assert.Equal("turn_003", anchor.Id);
        Assert.Equal(TurnStatus.Completed, anchor.Status);
        Assert.Empty(anchor.Items);
    }

    [Theory]
    [InlineData("before", null)]
    [InlineData("after", "turn_001_user")]
    public async Task ForkThreadAsync_PromptSuggestionRejectsPartialBoundaries(string position, string? itemId)
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "request", "answer");
        var created = 0;
        service.ThreadCreatedForBroadcast += _ => created++;

        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(source.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = new ThreadForkPoint { TurnId = "turn_001", Position = position, ItemId = itemId }
        }));
        Assert.Equal(0, created);
    }

    [Theory]
    [InlineData("Add a regression test")]
    [InlineData("")]
    public async Task ForkThreadAsync_PromptSuggestionAppendsToParentModelRequest(string suggestion)
    {
        var agentsPath = Path.Combine(_tempDir, "AGENTS.md");
        File.WriteAllText(agentsPath, "Keep responses concise.");
        var chatClient = new RecordingChatClient("Fix complete");
        await using var agentFactory = CreateAgentFactory(chatClient, [new EchoToolSource()]);
        var traceStore = new TraceStore(new WorkspaceStateDatabase(_tempDir), maxEventsPerSession: 5000, synchronousPersist: true);
        var service = CreateService(agentFactory, traceCollector: new TraceCollector(traceStore));
        var source = await service.CreateThreadAsync(MakeIdentity());
        await DrainAsync(service.SubmitInputAsync(source.Id, [new TextContent("Fix the timeout")]));
        var parentMessages = chatClient.LastMessages.Select(MessageText).ToArray();
        var parentTools = chatClient.LastOptions?.Tools?.Select(tool => tool.Name).ToArray();
        var parentModel = chatClient.LastOptions?.ModelId;
        var parentReasoning = chatClient.LastOptions?.Reasoning;
        var parentCacheKey = chatClient.LastPromptCacheKey;
        Assert.NotEmpty(parentTools ?? []);
        Assert.Equal(source.Id, parentCacheKey);
        var lastTurn = (await service.GetThreadAsync(source.Id)).Turns[^1];

        var fork = await service.ForkThreadAsync(source.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = new ThreadForkPoint { TurnId = lastTurn.Id }
        });
        Assert.Equal([agentsPath], await service.GetInstructionSourcesAsync(fork.Id));
        chatClient.ResponseText = suggestion;
        await DrainAsync(service.SubmitInputAsync(fork.Id, [new TextContent("Suggest the next message")]));

        Assert.Equal(parentMessages, chatClient.LastMessages.Take(parentMessages.Length).Select(MessageText));
        Assert.Equal(parentTools, chatClient.LastOptions?.Tools?.Select(tool => tool.Name));
        Assert.Equal(parentModel, chatClient.LastOptions?.ModelId);
        Assert.Equal(parentReasoning?.Effort, chatClient.LastOptions?.Reasoning?.Effort);
        Assert.Equal(parentReasoning?.Output, chatClient.LastOptions?.Reasoning?.Output);
        Assert.Equal(parentCacheKey, chatClient.LastPromptCacheKey);
        Assert.Contains("Suggest the next message", MessageText(chatClient.LastMessages.Last()));
        if (suggestion.Length > 0)
            Assert.Contains(fork.Turns[^1].Items, item => item.AsAgentMessage?.Text == suggestion);
        var relation = traceStore.DescribeSessionRelationships([fork.Id])[fork.Id];
        Assert.Equal(source.Id, relation.ParentSessionKey);
        Assert.Equal(source.Id, traceStore.DescribeSessionDeletion(fork.Id).RootThreadId);
        await service.DeleteThreadPermanentlyAsync(fork.Id);
        var outcomes = traceStore.GetEvents(fork.Id)
            .Where(evt => evt.Content == "Prompt suggestion outcome")
            .Select(evt =>
            {
                using var document = JsonDocument.Parse(evt.MetadataJson!);
                return document.RootElement.Clone();
            }).ToArray();
        Assert.Equal(2, outcomes.Length);
        Assert.Equal("started", outcomes[0].GetProperty("outcome").GetString());
        var outcome = outcomes[1];
        Assert.Equal(source.Id, outcome.GetProperty("parentThreadId").GetString());
        Assert.Equal(lastTurn.Id, outcome.GetProperty("parentTurnId").GetString());
        Assert.Equal(fork.Turns[^1].Id, outcome.GetProperty("turnId").GetString());
        Assert.Equal(suggestion.Length > 0 ? "text" : "empty", outcome.GetProperty("outcome").GetString());
        Assert.Null(await _store.LoadThreadAsync(fork.Id));
    }

    private SessionService CreateService(AgentFactory agentFactory, IChatClient? chatClient = null, TraceCollector? traceCollector = null)
    {
        var defaultAgent = chatClient == null
            ? agentFactory.CreateAgentForMode(AgentMode.Agent)
            : chatClient.AsAIAgent();
        return new SessionService(agentFactory, defaultAgent, _persistence, new SessionGate(), traceCollector: traceCollector);
    }

    private AgentFactory CreateAgentFactory(IChatClient? chatClient = null, IToolSource[]? toolSources = null, AppConfig? config = null)
    {
        config ??= AppConfigTestFactory.CreateOpenAI();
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
            toolSources: toolSources ?? []);
    }

    private SessionIdentity MakeIdentity() =>
        new()
        {
            ChannelName = "test",
            UserId = "user",
            WorkspacePath = _tempDir
        };

    private static void AddCompletedTurn(SessionThread thread, string turnId, string userText, string agentText)
    {
        var now = DateTimeOffset.UtcNow.AddSeconds(thread.Turns.Count);
        var user = new SessionItem
        {
            Id = $"{turnId}_user",
            TurnId = turnId,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = now,
            CompletedAt = now,
            Payload = new UserMessagePayload { Text = userText }
        };
        var agent = new SessionItem
        {
            Id = $"{turnId}_agent",
            TurnId = turnId,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = now.AddMilliseconds(1),
            CompletedAt = now.AddMilliseconds(1),
            Payload = new AgentMessagePayload { Text = agentText }
        };
        thread.Turns.Add(new SessionTurn
        {
            Id = turnId,
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            Input = user,
            Items = [user, agent],
            StartedAt = now,
            CompletedAt = now.AddMilliseconds(2)
        });
    }

    private static void AssertForkBoundaryNotice(SessionItem item, string sourceThreadId)
    {
        Assert.Equal(ItemType.SystemNotice, item.Type);
        var notice = Assert.IsType<SystemNoticePayload>(item.Payload);
        Assert.Equal("forked", notice.Kind);
        Assert.Equal(sourceThreadId, notice.SourceThreadId);
    }

    private static ChatClientAgent CreateAgent() =>
        new RecordingChatClient("unused").AsAIAgent();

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

    private static async Task DrainAsync(IAsyncEnumerable<SessionEvent> events)
    {
        await foreach (var _ in events)
        {
        }
    }

    private sealed class RecordingChatClient(string responseText) : IChatClient
    {
        public string ResponseText { get; set; } = responseText;

        public IReadOnlyList<ChatMessage> LastMessages { get; private set; } = [];

        public ChatOptions? LastOptions { get; private set; }

        public string? LastPromptCacheKey { get; private set; }

        public ConcurrentQueue<IReadOnlyList<ChatMessage>> Requests { get; } = new();

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            LastMessages = chatMessages.ToList();
            Requests.Enqueue(LastMessages);
            LastOptions = options?.Clone();
            LastPromptCacheKey = ProviderPromptCacheMetadata.ResolveKey(options);
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, ResponseText)]));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            LastMessages = chatMessages.ToList();
            Requests.Enqueue(LastMessages);
            LastOptions = options?.Clone();
            LastPromptCacheKey = ProviderPromptCacheMetadata.ResolveKey(options);
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent(ResponseText)]) { FinishReason = ChatFinishReason.Stop };
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }

    private sealed class EchoToolSource : AIFunctionToolSource
    {
        public override string SourceId => "fork-test-echo";

        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
        {
            yield return AIFunctionFactory.Create((string value) => value, name: "Echo", description: "Echo a value.");
        }
    }
}
