using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServicePrecomputeTests : SessionServiceRuntimeSignalTestBase
{
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task LocalPreparationDoesNotBlockTurnAndPreservesTheResponseAcrossTheCut(bool cold, bool failWhileWaiting)
    {
        var thread = await SeedCompactableThreadAsync(forceHighEstimate: false);
        ChatResponseUpdate[] updates = [
            new ChatResponseUpdate(ChatRole.Assistant, "completed after the cut"),
            UsageUpdate(1, 8_499, 10, 7_800)
        ];
        var main = new FakeChatClient(updates);
        var summary = new BlockingSummary();
        await using var factory = CreateAgentFactory(main,
            configureConfig: Configure, compactionChatClient: summary);
        var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        await service.ResumeThreadAsync(thread.Id);
        var first = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("before cut")]))
            .WaitAsync(TimeSpan.FromSeconds(10));
        Assert.DoesNotContain(first, e => IsSystemEvent(e, "compacting"));
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
        Assert.NotNull(pending);
        await summary.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(ProviderRequestKind.Compaction, summary.Kind);
        if (cold)
        {
            summary.Release.SetResult();
            Assert.NotNull(await pending);
            await service.DisposeAsync();
        }

        updates[0] = new ChatResponseUpdate(ChatRole.Assistant, "done");
        updates[1] = UsageUpdate(1, 1_000, 10, 0);
        if (cold)
        {
            service = CreateService(factory, main, useStreamingFunctionInvoker: true);
            await service.ResumeThreadAsync(thread.Id);
        }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var events = new List<string>();
        await foreach (var evt in service.SubmitInputAsync(thread.Id, [new TextContent("new request")], ct: timeout.Token))
        {
            var kind = evt.SystemEventPayload?.Kind;
            if (kind is not ("compacting" or "compacted"))
                continue;
            events.Add(kind);
            if (kind == "compacting")
            {
                if (failWhileWaiting)
                    summary.Release.TrySetException(new IOException("preparation unavailable"));
                else
                    summary.Release.TrySetResult();
            }
        }
        Assert.Equal<string>(cold ? ["compacted"] : ["compacting", "compacted"], events);
        Assert.Equal(failWhileWaiting ? 2 : 1, summary.Calls);
        var messages = await new SessionPersistenceService(new ThreadStore(_tempDir))
            .LoadModelHistoryAsync(thread.Id, CancellationToken.None);
        Assert.Single(messages, m => m.Text.Contains("prepared prefix", StringComparison.Ordinal));
        Assert.Single(messages, m => m.Text.Contains("completed after the cut", StringComparison.Ordinal));
        Assert.Single(messages, m => m.Text.Contains("new request", StringComparison.Ordinal));
        await service.DisposeAsync();
    }

    [Theory]
    [InlineData(false, 7_000)]
    [InlineData(true, 0)]
    public async Task DisabledOrColdRequestsDoNotStartMaintenance(bool enabled, long cached)
    {
        var thread = await SeedCompactableThreadAsync(forceHighEstimate: false);
        var main = new FakeChatClient([
            new ChatResponseUpdate(ChatRole.Assistant, "ok"), UsageUpdate(1, 8_100, 10, cached)
        ]);
        await using var factory = CreateAgentFactory(main, configureConfig: config =>
        {
            Configure(config);
            config.Compaction.PrecomputeCompactionEnabled = enabled;
        });
        var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        await service.ResumeThreadAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("question")]));
        Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer?.Pending);
        await service.DisposeAsync();
    }

    [Theory]
    [InlineData(8_100, null, false)]
    [InlineData(8_100, 4_100, false)]
    [InlineData(16_100, 8_100, true)]
    public async Task PreparationUsesRequestInputInsteadOfAggregateBilling(int billed, int? input, bool expected)
    {
        var thread = await SeedCompactableThreadAsync(forceHighEstimate: false);
        var usage = UsageUpdate(1, billed, 10, 3_000);
        ProviderContextUsage.Attach(usage.Contents.OfType<UsageContent>().Single(),
            input is { } tokens ? new ProviderContextUsage(tokens + 10, tokens) : null);
        var main = new FakeChatClient([new ChatResponseUpdate(ChatRole.Assistant, "ok"), usage]);
        await using var factory = CreateAgentFactory(main, configureConfig: Configure);
        await using var service = CreateService(factory, main, useStreamingFunctionInvoker: true);
        await service.ResumeThreadAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("question")]));
        Assert.Equal(expected, service.DebugGetRuntime(thread.Id)!.Precomputer?.Pending is not null);
    }

    [Fact]
    public async Task ApplicablePreCompactHookCannotBeBypassedByPreparation()
    {
        var thread = await SeedCompactableThreadAsync(forceHighEstimate: false);
        var main = new FakeChatClient([
            new ChatResponseUpdate(ChatRole.Assistant, "ok"), UsageUpdate(1, 8_100, 10, 7_000)
        ]);
        var hooks = new HooksFileConfig();
        hooks.Hooks[nameof(HookEvent.PreCompact)] =
        [
            new HookMatcherGroup
            {
                Matcher = "PreCompact",
                Hooks = [new HookEntry { Command = TestHookCommands.StderrAndExit("blocked", 2), Shell = TestHookCommands.Shell }]
            }
        ];
        await using var factory = CreateAgentFactory(main, configureConfig: Configure);
        var service = new SessionService(factory, new StreamingFunctionInvokingChatClient(main).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)), new SessionGate(), new HookRunner(hooks, _tempDir));
        await service.ResumeThreadAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("question")]));
        Assert.Null(service.DebugGetRuntime(thread.Id)!.Precomputer?.Pending);
        await service.DisposeAsync();
    }

    private static void Configure(AppConfig config)
    {
        ConfigureSmallCompaction(config);
        config.Compaction.SummaryMaxOutputTokens = 500;
    }

    private sealed class BlockingSummary : IChatClient
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Calls;
        public ProviderRequestKind? Kind { get; private set; }

        public async Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            if (Interlocked.Increment(ref Calls) == 1)
            {
                Kind = ProviderRequestContextScope.Current?.CurrentIdentity.RequestKind;
                Started.TrySetResult();
                await Release.Task.WaitAsync(cancellationToken);
            }
            return new ChatResponse(new ChatMessage(ChatRole.Assistant, "<summary>prepared prefix</summary>"));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
