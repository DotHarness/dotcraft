using System.ClientModel.Primitives;
using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using Microsoft.Extensions.AI;
using OpenAI.Responses;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests : IDisposable
{
    private readonly string _workspace = Path.Combine(Path.GetTempPath(), "NativeCompact_" + Guid.NewGuid().ToString("N"));
    private readonly NativeProvider _provider = new();

    public SessionServiceNativeCompactionTests()
    {
        Directory.CreateDirectory(Path.Combine(_workspace, ".git"));
        File.WriteAllText(Path.Combine(_workspace, "AGENTS.md"), "Preserve the blue project convention.");
    }

    [Fact]
    public async Task ManualCompaction_PreservesInstructionsCoverageAcrossContinuationAndColdResume()
    {
        const string threadId = "native-instructions";
        const string role = "Guard every release.";
        await using (var factory = CreateFactory())
        {
            var service = CreateService(factory);
            await service.CreateThreadAsync(new SessionIdentity
            {
                WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
            }, new ThreadConfiguration { RoleInstructions = role }, threadId: threadId);
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("initial question")]));

            var persistence = new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft")));
            var before = await persistence.LoadModelHistoryAsync(threadId, CancellationToken.None);
            Assert.Single(before, AgentInstructionsHistory.IsInstructions);
            await CompactAsync(service, threadId);
            var after = await persistence.LoadModelHistoryAsync(threadId, CancellationToken.None);
            Assert.Equal(before.Select(message => message.Text), after.Take(before.Count).Select(message => message.Text));
            Assert.Single(after.Skip(before.Count), message => message.Text.Contains(role, StringComparison.Ordinal));
            var recordsAfterCompact = await ReadRecordsAsync(threadId);
            var replacementIndex = Array.FindLastIndex(recordsAfterCompact, record => record.ProviderHistoryReplaced != null);
            var replacement = JsonSerializer.Serialize(recordsAfterCompact[replacementIndex].ProviderHistoryReplaced!.Entries);
            AssertContainsOnce(replacement, role);
            Assert.True(replacement.IndexOf(role, StringComparison.Ordinal) < replacement.IndexOf("initial question", StringComparison.Ordinal));
            var baseline = recordsAfterCompact.Last(record => record.WorldState != null).WorldState!;
            Assert.True(baseline.Full);
            Assert.Equal(recordsAfterCompact[replacementIndex].ProviderHistoryReplaced!.CoveredThroughTurnId, baseline.TurnId);
            Assert.Single(_provider.CompactHistories[^1], AgentInstructionsHistory.IsInstructions);
            Assert.Equal(before.Count, _provider.CompactHistories[^1].Count);

            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-first-compact")]));
            AssertContainsOnce(_provider.Requests[^1], "after-first-compact");
            AssertContainsOnce(_provider.Requests[^1], role);
            Assert.Contains("encrypted-test", _provider.Requests[^1]);
            await CompactAsync(service, threadId);
        }

        await using (var factory = CreateFactory())
        {
            var service = CreateService(factory);
            await service.GetThreadAsync(threadId);
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-cold-resume")]));
            AssertContainsOnce(_provider.Requests[^1], "after-cold-resume");
            AssertContainsOnce(_provider.Requests[^1], role);
            Assert.Contains("encrypted-test", _provider.Requests[^1]);
            await CompactAsync(service, threadId);
        }

        var records = await ReadRecordsAsync(threadId);
        Assert.Equal(3, records.Count(record => record.ProviderHistoryReplaced?.Reason == "remote_compaction"));
        Assert.DoesNotContain(records, record => record.Kind == RolloutKinds.ContextCompacted);
    }

    [Fact]
    public async Task ManualCompaction_FailureDoesNotInstallReplacement()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("hello")]));
        _provider.Failure = new IOException("transport failed");
        var result = await service.CompactThreadAsync(thread.Id);
        Assert.False(result.Outcome is "partial" or "compacted");
        var records = await ReadRecordsAsync(thread.Id);
        Assert.DoesNotContain(records, record => record.ProviderHistoryReplaced?.Reason == "remote_compaction");
    }

    [Fact]
    public async Task ReactiveCompaction_CoversRejectedInputAndAllowsResubmission()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("before-overflow")]));
        _provider.OverflowNextRequest = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("overflow-request")]));
        Assert.Single(_provider.Compactions);
        Assert.Single(_provider.CompactHistories.Single(), AgentInstructionsHistory.IsInstructions);
        Assert.Contains("overflow-request", JsonSerializer.Serialize(_provider.Compactions.Single().Input));
        using var rejected = JsonDocument.Parse(_provider.Requests[^1]);
        Assert.Equal(
            rejected.RootElement.GetProperty("input").EnumerateArray().Select(item => JsonSerializer.Serialize(item)),
            _provider.Compactions.Single().Input.SkipLast(1).Select(item => JsonSerializer.Serialize(item)));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("retry-after-overflow")]));
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], "retry-after-overflow");
    }

    [Fact]
    public async Task PromptSuggestionRejectedForContextLength_DoesNotCompact()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var parent = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("before-prediction")]));
        var fork = await service.ForkThreadAsync(parent.Id, new ThreadForkOptions
        {
            Ephemeral = true,
            Purpose = ThreadForkPurpose.PromptSuggestion,
            ForkPoint = new ThreadForkPoint { TurnId = parent.Turns[^1].Id }
        });

        _provider.OverflowNextRequest = true;
        await DrainAsync(service.SubmitInputAsync(fork.Id, [new TextContent("predict")]));

        Assert.Contains("predict", _provider.Requests[^1]);
        Assert.Empty(_provider.Compactions);
        Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(fork.Id)).Turns[^1].Status);
    }

    [Fact]
    public async Task PreTurnCompaction_ExcludesPendingUserAndAppendsItOnce()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("committed-prefix")]));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("pending-user-tail")]));
        Assert.Single(_provider.Compactions);
        Assert.DoesNotContain("pending-user-tail", JsonSerializer.Serialize(_provider.Compactions.Single().Input));
        AssertContainsOnce(_provider.Requests[^1], "pending-user-tail");
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
    }

    [Fact]
    public async Task InputCrossingThresholdCompactsBeforeFirstRequest_AndThatRequestCarriesThreadInstructions()
    {
        const string role = "Guard every release.";
        const string developer = "Reply only through the delivery tool.";
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, new ThreadConfiguration { RoleInstructions = role, DeveloperInstructions = developer });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("committed-prefix")]));

        await DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent(string.Join(' ', Enumerable.Range(0, 120_000).Select(static i => $"w{i}")))]));

        Assert.Single(_provider.Compactions);
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], role);
        AssertContainsOnce(_provider.Requests[^1], developer);
    }

    [Fact]
    public async Task Rollback_AfterPreTurnCompaction_KeepsNativeGenerationAndEstimate()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("committed-prefix")]));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("mistyped-tail")]));
        Assert.Single(_provider.Compactions);

        await service.RollbackThreadAsync(thread.Id, 1);

        var snapshot = service.TryGetContextUsageSnapshot(thread.Id);
        Assert.NotNull(snapshot);
        Assert.Equal("provider_compacted_estimate", snapshot!.Source);
        Assert.True(snapshot.Tokens > 0);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("edited-tail")]));
        Assert.Single(_provider.Compactions);
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], "edited-tail");
        Assert.DoesNotContain("mistyped-tail", _provider.Requests[^1]);
    }

    [Fact]
    public async Task Rollback_AfterPreTurnLocalCompaction_KeepsProjectedReplacement()
    {
        await using var factory = CreateFactory(oauth: false, smallTail: true);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("committed-prefix")]));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("mistyped-tail")]));

        var committedTurnId = (await service.ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Ascending)
            .FirstAsync()).Id;
        var records = await ReadRecordsAsync(thread.Id);
        var checkpoint = records.First(record => record.Kind == RolloutKinds.ContextCompacted);
        Assert.Equal(committedTurnId, checkpoint.ContextCompacted!.CoveredThroughTurnId);
        var projected = Assert.Single(records, record => record.ProviderHistoryReplaced?.Reason == "pre_turn_compaction");
        Assert.Equal(committedTurnId, projected.ProviderHistoryReplaced!.CoveredThroughTurnId);
        Assert.Empty(_provider.Compactions);
        var requestCount = _provider.Requests.Count;

        await service.RollbackThreadAsync(thread.Id, 1);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("edited-tail")]));

        Assert.Equal(requestCount + 1, _provider.Requests.Count);
        AssertContainsOnce(_provider.Requests[^1], "edited-tail");
        Assert.DoesNotContain("mistyped-tail", _provider.Requests[^1]);
        Assert.DoesNotContain("committed-prefix", _provider.Requests[^1]);
    }

    [Fact]
    public async Task PostTurnCompaction_CoversCurrentTurnAndLeavesNextTurnUncompacted()
    {
        await using var factory = CreateFactory(postTurnCompactThresholdPercent: 50);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("committed-prefix")]));
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("post-turn-covered")]));
        Assert.Single(_provider.Compactions);
        Assert.Contains("post-turn-covered", JsonSerializer.Serialize(_provider.Compactions.Single().Input));
        Assert.Equal(TurnStatus.Completed, (await service.GetThreadAsync(thread.Id)).Turns[^1].Status);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-post-turn")]));
        Assert.Single(_provider.Compactions);
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], "after-post-turn");
    }

    [Fact]
    public async Task MidTurnCompaction_CoversToolResultTail()
    {
        await using var factory = CreateFactory();
        SessionService? service = null;
        const string threadId = "mid-turn-guidance";
        var agent = factory.CreateAgentWithTools(
            [AIFunctionFactory.Create(async () =>
            {
                await service!.SteerTurnAsync(threadId, "turn_001", [new TextContent("steered-user-tail")]);
                return "tool-result-tail";
            }, name: "GetStatus")], null, factory.RuntimeContext, "Use the status tool.");
        service = new SessionService(factory, agent,
            new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft"))), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: threadId);
        _provider.ToolNextResponse = true;
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("check status")]));
        Assert.Single(_provider.Compactions);
        Assert.Contains("tool-result-tail", JsonSerializer.Serialize(_provider.Compactions.Single().Input));
        Assert.DoesNotContain("steered-user-tail", JsonSerializer.Serialize(_provider.Compactions.Single().Input));
        Assert.Single(_provider.CompactHistories.Single(), AgentInstructionsHistory.IsInstructions);
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        Assert.DoesNotContain("tool-result-tail", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], "steered-user-tail");
    }

    [Fact]
    public async Task ReactiveCompaction_CoversSteerAdmittedBeforeTheRejectedRequest()
    {
        await using var factory = CreateFactory();
        SessionService? service = null;
        const string threadId = "reactive-guidance";
        var agent = factory.CreateAgentWithTools(
            [AIFunctionFactory.Create(async () =>
            {
                await service!.SteerTurnAsync(threadId, "turn_001", [new TextContent("steered-before-overflow")]);
                _provider.OverflowNextRequest = true;
                return "tool-result";
            }, name: "GetStatus")], null, factory.RuntimeContext, "Use the status tool.");
        service = new SessionService(factory, agent,
            new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft"))), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        }, threadId: threadId);
        _provider.ToolNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("check status")]));
        Assert.Single(_provider.Compactions);
        AssertContainsOnce(JsonSerializer.Serialize(_provider.Compactions.Single().Input), "steered-before-overflow");
    }

    [Fact]
    public async Task ApiKeyResponses_LocalSummaryReplaysAndReloadsInstructions()
    {
        await using var factory = CreateFactory(oauth: false);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("summarize this conversation")]));
        var requestCount = _provider.Requests.Count;
        await CompactAsync(service, thread.Id);
        Assert.Empty(_provider.Compactions);
        Assert.True(_provider.Requests.Count > requestCount);
        Assert.All(_provider.Requests.Skip(requestCount), request => Assert.Contains("blue project", request));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("continue after summary")]));
        var history = await new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft")))
            .LoadModelHistoryAsync(thread.Id, CancellationToken.None);
        Assert.Single(history, AgentInstructionsHistory.IsInstructions);
    }

    private async Task<ThreadRolloutRecord[]> ReadRecordsAsync(string threadId)
    {
        var path = Directory.GetFiles(_workspace, threadId + ".jsonl", SearchOption.AllDirectories).Single();
        return (await File.ReadAllLinesAsync(path)).Select(line =>
            JsonSerializer.Deserialize<ThreadRolloutRecord>(line, SessionJsonOptions.Default)!).ToArray();
    }

    private static async Task CompactAsync(SessionService service, string threadId)
    {
        var result = await service.CompactThreadAsync(threadId);
        Assert.True(result.Outcome == "partial", result.Message ?? result.Outcome);
    }

    private AgentFactory CreateFactory(
        bool oauth = true,
        int postTurnCompactThresholdPercent = 0,
        bool smallTail = false,
        Action<AppConfig>? configure = null,
        IModelProvider? otherProvider = null)
    {
        var config = AppConfigTestFactory.CreateOpenAI(model: "gpt-test");
        config.Providers["openai"].Protocol = ModelProviderProtocols.OpenAIResponses;
        if (oauth)
            config.Providers["openai"].AuthMethod = ModelProviderAuthMethods.ChatGptOAuth;
        config.Compaction.ContextWindow = 200_000;
        config.Compaction.PostTurnCompactThresholdPercent = postTurnCompactThresholdPercent;
        if (smallTail)
        {
            config.Compaction.KeepRecentMinTokens = 1;
            config.Compaction.KeepRecentMinGroups = 1;
            config.Compaction.KeepRecentMaxTokens = 500;
            config.Compaction.MicrocompactEnabled = false;
        }
        configure?.Invoke(config);
        return new AgentFactory(_workspace, _workspace, config, new MemoryStore(_workspace),
            new SkillsLoader(_workspace), new AutoApproveApprovalService(), blacklist: null,
            toolSources: [], chatClientRegistry: otherProvider is null
                ? new ChatClientRegistry(_provider)
                : new ChatClientRegistry([_provider, otherProvider]));
    }

    private SessionService CreateService(AgentFactory factory, IRolloutWriter? rolloutWriter = null) => new(factory,
        factory.CreateDefaultAgent(),
        new SessionPersistenceService(rolloutWriter is null
            ? new ThreadStore(Path.Combine(_workspace, ".craft"))
            : new ThreadStore(Path.Combine(_workspace, ".craft"), null, null, rolloutWriter)),
        new SessionGate());

    private static async Task DrainAsync(IAsyncEnumerable<SessionEvent> events)
    {
        await foreach (var _ in events) { }
    }

    private static void AssertContainsOnce(string input, string text) => Assert.Equal(1,
        input.Split(text, StringSplitOptions.None).Length - 1);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_workspace, recursive: true); }
        catch { }
    }

    private sealed class NativeProvider : IModelProvider, IProviderNativeCompactorFactory,
        IResponsesToolSearchTransport, IResponsesLiteTransport, IChatGptResponsesCompactTransport, IProviderNativeCompactor,
        IProviderRuntimeMetadataResolver, IModelCatalogProvider
    {
        private readonly OpenAIClientProvider _historyProvider = new();
        private ProviderContextBudget? _contextBudget;
        private bool _useResponsesLite;
        public List<string> Requests { get; } = [];
        public List<ChatGptResponsesCompactRequest> Compactions { get; } = [];
        public List<IReadOnlyList<ChatMessage>> CompactHistories { get; } = [];
        public Exception? Failure { get; set; }
        public string? FailCompactionForModel { get; set; }
        private string _compactorModel = "gpt-test";
        public bool OverflowNextRequest { get; set; }
        public bool ReportHighUsageNextResponse { get; set; }
        public long? InputTokensNextResponse { get; set; }
        public ProviderContextBudget? AdvertisedContextBudget { get; set; }
        public bool AdvertisedUseResponsesLite { get; set; }
        public int CatalogFetchCount { get; private set; }
        public bool ToolNextResponse { get; set; }
        public string? TextBeforeNextTool { get; set; }
        public bool ReasoningNextResponse { get; set; }
        public string ResponseText { get; set; } = "ok";
        public Func<CancellationToken, Task>? BeforeNextResponse { get; set; }
        public Func<CancellationToken, Task>? BeforeNextCompact { get; set; }
        public IReadOnlyCollection<string> Protocols => [ModelProviderProtocols.OpenAIResponses];
        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => runtime.UseResponsesLite
            ? new OpenAIResponsesLiteChatClient(new ResponsesClient("sk-test"), runtime.Model,
                new EmptyClient(), this, "installation-test")
            : CreateClient();
        public IChatClient CreateClient() => new OpenAIResponsesToolSearchChatClient(
            new ResponsesClient("sk-test"), "gpt-test", new EmptyClient(), this);
        public object? GetService(Type type, object? key = null) =>
            type == typeof(IProviderHistorySessionFactory) ? _historyProvider :
            type.IsInstanceOfType(this) ? this : null;
        public Task<ModelCatalogResult> FetchModelsAsync(EffectiveModelRuntime runtime, CancellationToken cancellationToken)
        {
            CatalogFetchCount++;
            _contextBudget = AdvertisedContextBudget;
            _useResponsesLite = AdvertisedUseResponsesLite;
            return Task.FromResult(new ModelCatalogResult { Success = true });
        }

        public ProviderRuntimeMetadata Resolve(EffectiveModelRuntime runtime) => new(_useResponsesLite, _contextBudget);
        public IProviderNativeCompactor CreateCompactor(EffectiveModelRuntime runtime, IChatClient? rawRepresentationClient = null) =>
            runtime.UseResponsesLite
                ? new OpenAIResponsesCompactor(runtime.Model, true, this, rawRepresentationClient, "installation-test")
                : WithCompactorModel(runtime.Model);

        private NativeProvider WithCompactorModel(string model)
        {
            _compactorModel = model;
            return this;
        }

        public Task<ProviderNativeCompactionReplacement> CompactAsync(ProviderNativeCompactionInput input,
            IReadOnlyList<ChatMessage> neutralHistory, ChatOptions? options, CancellationToken cancellationToken)
        {
            CompactHistories.Add(neutralHistory);
            return new OpenAIResponsesCompactor(_compactorModel, false, this)
                .CompactAsync(input, neutralHistory, options, cancellationToken);
        }

        public async Task<ChatGptResponsesCompactResponse> CompactAsync(ChatGptResponsesCompactRequest request,
            CancellationToken cancellationToken)
        {
            Compactions.Add(request);
            if (BeforeNextCompact is { } beforeCompact)
            {
                BeforeNextCompact = null;
                await beforeCompact(cancellationToken);
            }
            if (Failure is not null)
                throw Failure;
            if (string.Equals(request.Model, FailCompactionForModel, StringComparison.Ordinal))
                throw new ChatGptResponsesCompactProviderException("model_not_found", "previous model unavailable");
            return new ChatGptResponsesCompactResponse
            {
                Output = [JsonSerializer.SerializeToElement(new { type = "compaction", encrypted_content = "encrypted-test" })]
            };
        }

        public IAsyncEnumerable<StreamingResponseUpdate> CreateResponseStreamingAsync(
            CreateResponseOptions options, CancellationToken cancellationToken) =>
            CreateResponseStreamingAsync(ModelReaderWriter.Write(options), cancellationToken);

        public async IAsyncEnumerable<StreamingResponseUpdate> CreateResponseStreamingAsync(BinaryData body,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Add(body.ToString());
            if (BeforeNextResponse is { } beforeResponse)
            {
                BeforeNextResponse = null;
                await beforeResponse(cancellationToken);
            }
            if (ReasoningNextResponse)
            {
                ReasoningNextResponse = false;
                yield return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString("""
                    {"type":"response.output_item.done","sequence_number":0,"output_index":0,
                     "item":{"type":"reasoning","id":"rs_old","summary":[{"type":"summary_text","text":"old reasoning marker"}],
                     "encrypted_content":"old-reasoning-cache"}}
                    """))!;
            }
            if (OverflowNextRequest)
            {
                OverflowNextRequest = false;
                throw new InvalidOperationException("context_length_exceeded");
            }
            var tool = ToolNextResponse;
            ToolNextResponse = false;
            if (tool)
            {
                if (TextBeforeNextTool is { } text)
                {
                    TextBeforeNextTool = null;
                    yield return new StreamingResponseOutputTextDeltaUpdate
                    {
                        SequenceNumber = 0, ItemId = "msg_before_tool", OutputIndex = 0, ContentIndex = 0, Delta = text
                    };
                }
                yield return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString("""
                     {"type":"response.output_item.done","sequence_number":1,"output_index":0,
                     "item":{"type":"function_call","id":"fc_test","call_id":"call_test","name":"GetStatus",
                     "arguments":"{}","status":"completed"}}
                    """))!;
            }
            else
            {
                yield return new StreamingResponseOutputTextDeltaUpdate
                {
                    SequenceNumber = 0, ItemId = "msg_test", OutputIndex = 0, ContentIndex = 0, Delta = ResponseText
                };
                yield return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString($$$"""
                    {"type":"response.output_item.done","sequence_number":1,"output_index":0,
                     "item":{"type":"message","id":"msg_test","role":"assistant","status":"completed",
                      "phase":"final_answer","internal_chat_message_metadata_passthrough":{"turn_id":"provider-turn"},
                      "content":[{"type":"output_text","text":"{{{ResponseText}}}","annotations":[]}]}}
                    """))!;
            }
            var inputTokens = ReportHighUsageNextResponse ? 900_000 : InputTokensNextResponse;
            ReportHighUsageNextResponse = false;
            InputTokensNextResponse = null;
            if (inputTokens is { } tokens)
            {
                yield return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString($$"""
                    {"type":"response.completed","sequence_number":2,"response":{"id":"resp_test","object":"response",
                     "model":"gpt-test","status":"completed","output":[],
                     "usage":{"input_tokens":{{tokens}},"output_tokens":10,"total_tokens":{{tokens + 10}}
                     }
                    }
                    }
                    """))!;
            }
            await Task.CompletedTask;
        }
    }

    private sealed class EmptyClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default) => Task.FromResult(new ChatResponse([]));
        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await Task.CompletedTask;
            yield break;
        }
        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
