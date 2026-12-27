using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    private const string NeutralModel = "neutral-test";
    private readonly NeutralProvider _neutral = new();

    [Fact]
    public async Task ProviderChangeAfterNativeCompaction_SendsTheHandoffSummaryInsteadOfTheTranscript()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ResponseText = "handoff-summary";
        var nativeRequests = _provider.Requests.Count;

        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("on-other")]));

        var summaryRequest = Assert.Single(_provider.Requests.Skip(nativeRequests));
        Assert.Contains("encrypted-test", summaryRequest);
        Assert.DoesNotContain("on-other", summaryRequest);
        var sent = Transcript(_neutral.Requests[0]);
        Assert.Contains("handoff-summary", sent);
        AssertContainsOnce(sent, "on-other");
        Assert.DoesNotContain("first-turn", sent);
        Assert.DoesNotContain("second-turn", sent);
        Assert.DoesNotContain("after-second", sent);
        Assert.Contains(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);

        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("second-on-other")]));
        Assert.Equal(nativeRequests + 1, _provider.Requests.Count);
    }

    [Fact]
    public async Task HandoffSummaryRejectedBelowBlockingLimit_FailsHandoffAndContinuesOnNeutralHistory()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunNeutralTurnAfterRejectedHandoffAsync(service);

        var sent = Transcript(Assert.Single(_neutral.Requests));
        AssertContainsOnce(sent, "first-neutral-input");
        Assert.Contains("first-turn", sent);
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
        Assert.Equal(TurnStatus.Completed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
    }

    [Fact]
    public async Task ExhaustedSource_IsNotCalledAgainAfterNeutralSampling()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        var before = _provider.Requests.Count;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);

        const int turns = 12;
        for (var i = 1; i <= turns; i++)
        {
            _provider.BeforeNextResponse = RejectQuota;
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent($"target-{i}.")]));
        }

        Assert.Equal(before + 1, _provider.Requests.Count);
        Assert.Equal(turns, _neutral.Requests.Count);
        var transcript = Transcript(_neutral.Requests[^1]);
        Assert.Contains("first-turn", transcript);
        Assert.DoesNotContain("encrypted-test", transcript);
        for (var i = 1; i <= turns; i++)
            AssertContainsOnce(transcript, $"target-{i}.");
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
    }

    [Fact]
    public async Task KnownSourceQuotaFailure_SkipsHandoff()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.BeforeNextResponse = RejectQuota;
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("over quota")]));
        var before = _provider.Requests.Count;

        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await foreach (var evt in service.SubmitInputAsync(threadId, [new TextContent("new input")]))
            Assert.NotEqual("compacting", evt.SystemEventPayload?.Kind);

        Assert.Equal(before, _provider.Requests.Count);
        AssertContainsOnce(Transcript(Assert.Single(_neutral.Requests)), "new input");
    }

    private static Task RejectQuota(CancellationToken _) => Task.FromException(new ProviderFailureException(
        new ProviderFailure(ProviderFailureKind.UsageLimitExceeded, 429, "usage_limit_reached"),
        new InvalidOperationException("Quota exhausted")));

    [Fact]
    public async Task ReturnToResponsesAfterHandoff_RebuildsFromTheHandoffCheckpoint()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ResponseText = "handoff-summary";
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("on-other")]));
        _provider.ResponseText = "ok";

        await SwitchProviderAsync(service, threadId, "openai", "gpt-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("back-on-responses")]));

        var returned = _provider.Requests[^1];
        Assert.Contains("handoff-summary", returned);
        Assert.Contains("on-other", returned);
        Assert.DoesNotContain("encrypted-test", returned);
        Assert.DoesNotContain("first-turn", returned);
        Assert.Equal("protocol_return", (await ReadRecordsAsync(threadId))
            .Last(record => record.ProviderHistoryReplaced != null).ProviderHistoryReplaced!.Reason);
    }

    [Fact]
    public async Task ProviderChangeWithoutNativeCompaction_SendsTheNeutralHistoryWithoutHandoff()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first-turn")]));
        var nativeRequests = _provider.Requests.Count;

        await SwitchProviderAsync(service, thread.Id, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("on-other")]));

        Assert.Equal(nativeRequests, _provider.Requests.Count);
        Assert.Contains("first-turn", Transcript(_neutral.Requests[0]));
        Assert.DoesNotContain(await ReadRecordsAsync(thread.Id), record => record.ContextCompacted != null);
    }

    [Fact]
    public async Task HandoffFailureAboveBlockingLimit_TargetCompactsNeutralHistoryBeforeSampling()
    {
        await using var factory = CreateHandoffFactory(smallTail: true);
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        _provider.BeforeNextResponse = RejectQuota;

        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("target-input")]));

        Assert.Equal(TurnStatus.Completed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
        Assert.Single(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
        Assert.Equal(2, _neutral.Requests.Count);
        Assert.DoesNotContain("target-input", Transcript(_neutral.Requests[0]));
        AssertContainsOnce(Transcript(_neutral.Requests[^1]), "target-input");
        Assert.All(_neutral.Requests, messages => Assert.DoesNotContain("encrypted-test", Transcript(messages)));
    }

    [Fact]
    public async Task TargetSummaryFailureAboveBlockingLimit_PreservesInputAndStopsBeforeSampling()
    {
        await using var factory = CreateHandoffFactory(smallTail: true);
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        _provider.BeforeNextResponse = RejectQuota;
        _neutral.RejectSummary = true;

        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("keep-this-input")]));

        var failed = (await service.GetThreadAsync(threadId)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failed.Status);
        Assert.Equal("keep-this-input", failed.Input!.AsUserMessage!.Text);
        Assert.DoesNotContain("keep-this-input", Transcript(Assert.Single(_neutral.Requests)));
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
    }

    [Fact]
    public async Task ThrottledHandoff_RetriesAfterProviderDeadlineOnlyWhileTheWindowIsStillCurrent()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        var before = _provider.Requests.Count;
        var clock = new DotCraft.Tests.Providers.RetryTestClock();
        var failure = new ProviderFailure(ProviderFailureKind.RateLimitExceeded, 429)
        {
            RetryDeadline = ProviderRetryDeadline.FromDelay(TimeSpan.FromMinutes(1), clock)
        };
        _provider.BeforeNextResponse = _ => Task.FromException(
            new ProviderFailureException(failure, new InvalidOperationException("throttled")));
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("attempt")]));
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("too early")]));
        Assert.Equal(before + 1, _provider.Requests.Count);

        clock.Advance(TimeSpan.FromMinutes(1));
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("retry")]));

        Assert.Equal(before + 2, _provider.Requests.Count);
        Assert.Single(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
    }

    [Theory]
    [InlineData(ProviderFailureKind.UsageLimitExceeded, 1)]
    [InlineData(ProviderFailureKind.Unauthorized, 1)]
    [InlineData(ProviderFailureKind.InternalServerError, 3)]
    public async Task BlockedTarget_BoundsAttemptsOnTheSameSourceWindow(ProviderFailureKind kind, int attempts)
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        var before = _provider.Requests.Count;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);

        var failure = new ProviderFailure(kind);
        for (var i = 0; i < 4; i++)
        {
            _provider.BeforeNextResponse = _ => Task.FromException(
                new ProviderFailureException(failure, new InvalidOperationException("source unavailable")));
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("retry")]));
            var failed = (await service.GetThreadAsync(threadId)).Turns[^1];
            Assert.Equal(TurnStatus.Failed, failed.Status);
            Assert.Equal("agent_context_compaction_failed", failed.Items.Single(item => item.Type == ItemType.Error).AsError!.Code);
        }

        Assert.Empty(_neutral.Requests);
        Assert.Equal(before + attempts, _provider.Requests.Count);
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
    }

    [Fact]
    public async Task PreviousProviderRemovedAboveBlockingLimit_FailsTheTurnWithCompactionError()
    {
        string threadId;
        await using (var factory = CreateHandoffFactory())
        {
            var service = CreateService(factory);
            threadId = await RunFullWindowAsync(service);
        }

        await using var resumedFactory = CreateFactory(
            configure: config =>
            {
                config.Providers.Remove("openai");
                config.Providers["other"] = new AppConfig.ModelProviderConfig
                {
                    Protocol = ModelProviderProtocols.AnthropicMessages, ApiKey = "sk-ant-test", EndPoint = "https://127.0.0.1:9"
                };
                config.ProviderId = "other";
                config.ProviderPreferences["other"] = new ModelPreference { Model = NeutralModel };
            },
            otherProvider: _neutral);
        var resumed = CreateService(resumedFactory);
        await SwitchProviderAsync(resumed, threadId, "other", NeutralModel);
        await DrainAsync(resumed.SubmitInputAsync(threadId, [new TextContent("after-removal")]));

        Assert.Empty(_neutral.Requests);
        var failedTurn = (await resumed.GetThreadAsync(threadId)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);
    }

    [Fact]
    public async Task HandoffCheckpointCommitFailureAboveBlockingLimit_FailsTheTurnWithCompactionError()
    {
        var writer = new FailingCheckpointWriter();
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory, writer);
        var threadId = await RunFullWindowAsync(service);

        writer.FailCheckpoints = true;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("blocked-handoff")]));

        Assert.Empty(_neutral.Requests);
        var failedTurn = (await service.GetThreadAsync(threadId)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);
    }

    private AgentFactory CreateHandoffFactory(bool smallTail = false) => CreateFactory(
        smallTail: smallTail,
        configure: config => config.Providers["other"] = new AppConfig.ModelProviderConfig
        {
            Protocol = ModelProviderProtocols.AnthropicMessages, ApiKey = "sk-ant-test", EndPoint = "https://127.0.0.1:9"
        },
        otherProvider: _neutral);

    private async Task<string> RunNeutralTurnAfterRejectedHandoffAsync(SessionService service)
    {
        var threadId = await RunCompactedThreadAsync(service);
        var nativeRequests = _provider.Requests.Count;
        _provider.OverflowNextRequest = true;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("first-neutral-input")]));

        Assert.Single(_provider.Requests.Skip(nativeRequests));
        return threadId;
    }

    private async Task<string> RunFullWindowAsync(SessionService service)
    {
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("fill-window")]));
        return threadId;
    }

    private async Task<string> RunCompactedThreadAsync(SessionService service)
    {
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first-turn")]));
        await CompactAsync(service, thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("second-turn")]));
        await CompactAsync(service, thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-second")]));
        return thread.Id;
    }

    private static async Task SwitchProviderAsync(SessionService service, string threadId, string providerId, string model)
    {
        var thread = await service.GetThreadAsync(threadId);
        var configuration = ThreadConfigurationCloner.Clone(thread.Configuration ?? new ThreadConfiguration());
        configuration.ProviderId = providerId;
        configuration.Model = model;
        await service.UpdateThreadConfigurationAsync(threadId, configuration);
    }

    private static string Transcript(IReadOnlyList<ChatMessage> messages) =>
        string.Join("\n", messages.Select(message => message.Text));

    private sealed class NeutralProvider : IModelProvider
    {
        public List<IReadOnlyList<ChatMessage>> Requests { get; } = [];
        public List<string> RequestModels { get; } = [];
        public long? InputTokensNextResponse { get; set; }
        public bool RejectSummary { get; set; }
        public IReadOnlyCollection<string> Protocols => [ModelProviderProtocols.AnthropicMessages];
        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => new Client(this, runtime.Model);

        private sealed class Client(NeutralProvider owner, string model) : IChatClient
        {
            public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
                CancellationToken cancellationToken = default)
            {
                owner.Requests.Add(messages.ToList());
                owner.RequestModels.Add(model);
                if (owner.RejectSummary)
                    throw new ProviderFailureException(new ProviderFailure(ProviderFailureKind.Unauthorized, 401),
                        new InvalidOperationException("target unavailable"));
                return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "ok")));
            }

            public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
                ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
            {
                owner.Requests.Add(messages.ToList());
                owner.RequestModels.Add(model);
                await Task.CompletedTask;
                yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
                if (owner.InputTokensNextResponse is { } inputTokens)
                {
                    owner.InputTokensNextResponse = null;
                    yield return new ChatResponseUpdate
                    {
                        Role = ChatRole.Assistant,
                        Contents = [new UsageContent(new UsageDetails { InputTokenCount = inputTokens, OutputTokenCount = 10 })]
                    };
                }
            }

            public object? GetService(Type serviceType, object? serviceKey = null) => null;
            public void Dispose() { }
        }
    }

    private sealed class FailingCheckpointWriter : IRolloutWriter
    {
        private readonly OrderedRolloutWriter _inner = new();
        public bool FailCheckpoints { get; set; }

        public Task AddBatchAsync(string threadId, string path, IReadOnlyList<ThreadRolloutRecord> records,
            CancellationToken ct = default)
        {
            if (FailCheckpoints && records.Any(record => record.ContextCompacted is not null))
                throw new RolloutPersistenceException("checkpoint write failed", new IOException("disk full"));
            return _inner.AddBatchAsync(threadId, path, records, ct);
        }

        public Task<RolloutWriteReceipt> FlushAsync(string threadId, CancellationToken ct = default) => _inner.FlushAsync(threadId, ct);
        public Task CloseAsync(string threadId, CancellationToken ct = default, bool discardPending = false) =>
            _inner.CloseAsync(threadId, ct, discardPending);
        public Task ShutdownAllAsync(CancellationToken ct = default) => _inner.ShutdownAllAsync(ct);
    }
}
