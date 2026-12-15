using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceIdleCompactionTests : SessionServiceRuntimeSignalTestBase
{
    private const int OrdinaryThreshold = 340_000;
    private readonly PromptCacheTestClock _clock = new();
    private readonly CountingSummary _summary = new();
    private readonly ChatResponseUpdate[] _updates =
    [
        new(ChatRole.Assistant, "seed answer"),
        UsageUpdate(1, 1_000, 10, 0)
    ];

    [Theory]
    [InlineData(200_000, 190_000, 0, 200_000, 114, "idle")]
    [InlineData(200_000, 190_000, 0, 199_999, 60, "idle")]
    [InlineData(200_000, 0, 190_000, 0, 60, "idle")]
    [InlineData(OrdinaryThreshold, 330_000, 0, 0, 60, "cacheExpired")]
    public async Task FirstPreTurnAtExpiryReusesOnePreparedSummaryAndPreservesTheTail(
        int input, int cacheRead, int cacheWrite, int forkRead, int expiryMinutes, string expectedReason)
    {
        _summary.Usage = new UsageDetails { InputTokenCount = input + 10, CachedInputTokenCount = forkRead };
        var main = new RecordingSampler(_updates);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, input, cacheRead, cacheWrite);
        var coveredTurnId = thread.Turns.Last().Id;
        await using var store = new ThreadStore(_tempDir);

        if (input == OrdinaryThreshold)
        {
            await WaitForPreparationAsync(service, thread.Id);
            _clock.Advance(TimeSpan.FromMinutes(54));
        }
        else
        {
            _clock.Advance(TimeSpan.FromMinutes(54) - TimeSpan.FromSeconds(1));
            Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer?.Pending);
            _clock.Advance(TimeSpan.FromSeconds(1));
            await WaitForPreparationAsync(service, thread.Id);
        }

        Assert.Equal(1, _summary.Calls);
        Assert.Empty(await store.LoadCompactionCheckpointsAsync(thread.Id));
        _clock.Advance(TimeSpan.FromMinutes(expiryMinutes - 54));
        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("new request")]));

        Assert.Single(events, e => IsSystemEvent(e, "compacted"));
        Assert.DoesNotContain(events, e => IsSystemEvent(e, "compacting"));
        Assert.Equal(1, _summary.Calls);
        var checkpoint = Assert.Single(await store.LoadCompactionCheckpointsAsync(thread.Id));
        Assert.Equal(coveredTurnId, checkpoint.CoveredThroughTurnId);

        var persisted = Assert.IsType<SessionThread>(await store.LoadThreadAsync(thread.Id));
        var notice = Assert.Single(persisted.Turns.SelectMany(t => t.Items), item => item.AsSystemNotice?.Kind == "compacted");
        var contract = AppServerContractMapper.ToContract(notice.ToWire());
        Assert.True(DotCraft.Protocol.SessionItemPayloadParser.Parse(contract)
            .TryGet<DotCraft.Protocol.AppServer.SystemNoticePayload>(out var payload));
        Assert.Equal("auto", payload!.Trigger);
        Assert.Equal(expectedReason, payload.Reason);

        AssertCompactedHistory(main.LastMessages);
        AssertCompactedHistory(await new SessionPersistenceService(store)
            .LoadModelHistoryAsync(thread.Id, CancellationToken.None));
    }

    [Theory]
    [InlineData(2_000, true)]
    [InlineData(OrdinaryThreshold, false)]
    public async Task OnlyAFullPrefixReadByOrdinaryPreparationExtendsExpiry(int forkRead, bool compactAtOneHour)
    {
        var main = new RecordingSampler(_updates, _clock);
        _summary.Usage = new UsageDetails
        {
            InputTokenCount = OrdinaryThreshold + 10,
            CachedInputTokenCount = forkRead,
            AdditionalCounts = new() { ["CacheWriteInputTokenCount"] = OrdinaryThreshold - forkRead }
        };
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, OrdinaryThreshold, 330_000);
        await WaitForPreparationAsync(service, thread.Id);

        _clock.Advance(TimeSpan.FromMinutes(59));
        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("resume")]));

        Assert.Equal(compactAtOneHour, events.Any(e => IsSystemEvent(e, "compacted")));
        Assert.Equal(1, _summary.Calls);
    }

    [Theory]
    [InlineData(60 * 60 - 1, 0, false)]
    [InlineData(65 * 60, 200_000, false)]
    [InlineData(114 * 60 - 1, 200_000, false)]
    [InlineData(60 * 60, 0, true)]
    public async Task WarmCacheOrNonSummaryKeepsOriginalHistory(int seconds, int forkRead, bool nonSummary)
    {
        _summary.Usage = new UsageDetails { InputTokenCount = 200_010, CachedInputTokenCount = forkRead };
        _summary.NonSummary = nonSummary;
        var main = new RecordingSampler(_updates);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, 200_000, 190_000);

        _clock.Advance(TimeSpan.FromMinutes(54));
        await WaitForPreparationAsync(service, thread.Id);
        _clock.Advance(TimeSpan.FromSeconds(seconds) - TimeSpan.FromMinutes(54));
        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("early return")]));

        Assert.DoesNotContain(events, e => IsSystemEvent(e, "compacted") || IsSystemEvent(e, "compacting"));
        Assert.DoesNotContain(events, e => e.Payload is SessionItem { AsSystemNotice.Kind: "compacted" });
        Assert.Contains(main.LastMessages, m => m.Text.Contains("seed 0", StringComparison.Ordinal));
        Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer?.Pending);
        Assert.Equal(1, _summary.Calls);
    }

    [Fact]
    public async Task ReturningWhileIdlePreparationIsRunningCancelsItWithoutBlockingTheNewTurn()
    {
        var main = new RecordingSampler(_updates);
        _summary.Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, 200_000, 190_000);
        _clock.Advance(TimeSpan.FromMinutes(54));
        await _summary.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending!;

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("resume")]))
            .WaitAsync(TimeSpan.FromSeconds(5));

        Assert.Null(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.DoesNotContain(events, e => IsSystemEvent(e, "compacted") || IsSystemEvent(e, "compacting"));
        Assert.Contains(main.LastMessages, m => m.Text.Contains("resume", StringComparison.Ordinal));
        Assert.Equal(1, _summary.Calls);
    }

    [Theory]
    [InlineData("another-model", null)]
    [InlineData(null, 300_000)]
    public async Task ChangingModelOrWindowBeforeIdleDeadlineSkipsTheRequest(string? model, int? window)
    {
        var main = new RecordingSampler(_updates);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, 200_000, 190_000);
        Assert.Equal(1, _clock.PendingTimers);

        var config = ThreadConfigurationCloner.Clone(thread.Configuration!);
        config.Model = model ?? config.Model;
        config.AutoCompactWindow = window;
        await service.UpdateThreadConfigurationAsync(thread.Id, config);
        _clock.Advance(TimeSpan.FromMinutes(54));

        Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending);
        Assert.Equal(0, _summary.Calls);
    }

    [Theory]
    [InlineData(53)]
    [InlineData(56)]
    public async Task ReturningBeforeTheTimerOrWakingLateNeverStartsASummary(int minutes)
    {
        var main = new RecordingSampler(_updates);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, 200_000, 190_000);
        Assert.Equal(1, _clock.PendingTimers);

        _clock.Advance(TimeSpan.FromMinutes(minutes));
        Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("resume")]));
        Assert.Equal(0, _clock.PendingTimers);
        _clock.Advance(TimeSpan.FromHours(1));
        Assert.Equal(0, _summary.Calls);
    }

    [Theory]
    [InlineData(199_999, 190_000, "1h", true)]
    [InlineData(200_000, 0, "1h", true)]
    [InlineData(200_000, 190_000, "5m", true)]
    [InlineData(200_000, 190_000, "1h", false)]
    [InlineData(200_000, 190_000, "1h", true, false)]
    public async Task IneligibleSamplingDoesNotScheduleOrSummarizeAtExpiry(
        int input, int cacheRead, string ttl, bool anthropic, bool enabled = true)
    {
        var main = new RecordingSampler(_updates);
        await using var factory = CreateAgentFactory(main, configureConfig: config =>
        {
            Configure(config);
            config.PromptCaching.Ttl = ttl;
            config.Compaction.IdleCompactionEnabled = enabled;
            if (!anthropic)
                config.Providers[config.ProviderId].Protocol = ModelProviderProtocols.OpenAI;
        }, compactionChatClient: _summary);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        var thread = await SampleAsync(service, input, cacheRead);

        Assert.Equal(0, _clock.PendingTimers);
        _clock.Advance(TimeSpan.FromHours(1));
        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("new request")]));

        Assert.DoesNotContain(events, e => IsSystemEvent(e, "compacted") || IsSystemEvent(e, "compacting"));
        Assert.Contains(main.LastMessages, m => m.Text.Contains("seed 0", StringComparison.Ordinal));
        Assert.Equal(0, _summary.Calls);
    }

    private static void Configure(AppConfig config)
    {
        const string model = "sample-model";
        config.Providers[config.ProviderId].Protocol = ModelProviderProtocols.AnthropicMessages;
        config.ProviderPreferences[config.ProviderId] = new ModelPreference { Model = model };
        config.PromptCaching.ModelPatterns = [model];
        ConfigureSmallCompaction(config);
        config.Compaction.ContextWindow = 400_000 + config.Compaction.SummaryReserveTokens;
        config.Compaction.SummaryMaxOutputTokens = 500;
    }

    private async Task<SessionThread> SampleAsync(SessionService service, int input, int cacheRead, int cacheWrite = 0)
    {
        service.IdleCompactionClock = _clock;
        var thread = await service.CreateThreadAsync(MakeIdentity());
        for (var i = 0; i < 4; i++)
            await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent($"seed {i} " + new string('u', 1200))]));

        _updates[0] = new ChatResponseUpdate(ChatRole.Assistant, "answer after snapshot");
        _updates[1] = UsageUpdate(1, input, 10, cacheRead);
        if (cacheWrite > 0)
            _updates[1].Contents.OfType<UsageContent>().Single().Details.AdditionalCounts =
                new() { ["CacheWriteInputTokenCount"] = cacheWrite };

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("before idle")]));
        Assert.DoesNotContain(events, e => IsSystemEvent(e, "compacted") || IsSystemEvent(e, "compacting"));
        _updates[0] = new ChatResponseUpdate(ChatRole.Assistant, "done");
        _updates[1] = UsageUpdate(1, 1_000, 10, 0);
        thread = await service.GetThreadAsync(thread.Id);
        Assert.Equal(TurnStatus.Completed, thread.Turns.Last().Status);
        return thread;
    }

    private static async Task WaitForPreparationAsync(SessionService service, string threadId)
    {
        var pending = service.DebugGetRuntime(threadId)!.Precomputer!.Pending;
        Assert.NotNull(pending);
        Assert.NotNull(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
    }

    private static void AssertCompactedHistory(IEnumerable<ChatMessage> history)
    {
        Assert.DoesNotContain(history, m => m.Text.Contains("seed 0", StringComparison.Ordinal));
        Assert.Single(history, m => m.Text.Contains("prepared prefix", StringComparison.Ordinal));
        Assert.Single(history, m => m.Text.Contains("answer after snapshot", StringComparison.Ordinal));
        Assert.Single(history, m => m.Text.Contains("new request", StringComparison.Ordinal));
    }

    private sealed class RecordingSampler(ChatResponseUpdate[] updates, PromptCacheTestClock? clock = null)
        : DelegatingChatClient(new FakeChatClient(updates))
    {
        public IReadOnlyList<ChatMessage> LastMessages { get; private set; } = [];

        public override IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            clock?.Advance(TimeSpan.FromMinutes(1));
            LastMessages = messages.ToArray();
            return base.GetStreamingResponseAsync(LastMessages, options, cancellationToken);
        }
    }

    private sealed class CountingSummary() : DelegatingChatClient(new SummaryChatClient("<summary>prepared prefix</summary>"))
    {
        public int Calls;
        public UsageDetails? Usage;
        public bool NonSummary;
        public TaskCompletionSource? Started;

        public override async Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Calls);
            if (Started is not null)
            {
                Started.TrySetResult();
                await Task.Delay(Timeout.Infinite, cancellationToken);
            }
            if (NonSummary)
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, "I can help with that."));
            var response = await base.GetResponseAsync(messages, options, cancellationToken);
            response.Usage = Usage;
            return response;
        }
    }
}
