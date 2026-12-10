using System.Collections.Concurrent;
using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Channels;
using DotCraft.Core.Telemetry;
using DotCraft.Sessions;
using DotCraft.Tests.Contributions;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionTelemetryTests
{
    [Theory]
    [InlineData(false, "completed")]
    [InlineData(true, "failed")]
    public async Task LiveTurnEmitsSpansAndBoundedMetricsWithoutLocalTracing(bool fail, string expectedStatus)
    {
        using var host = new ContributionAgentHost("SessionTelemetry");
        using IChatClient client = fail ? new FailingContributionChatClient() : new ContributionChatClient("private reply");
        var factory = host.CreateFactory(null, client);
        await using var store = new ThreadStore(host.WorkspacePath);
        var service = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var testContext = new AsyncLocal<bool> { Value = true };
        var spans = new ConcurrentQueue<Activity>();
        string? targetThreadId = null;
        bool MatchesCurrentTest() =>
            testContext.Value
            || (targetThreadId is not null
                && Equals(targetThreadId, Activity.Current?.GetTagItem("gen_ai.conversation.id")));

        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = span =>
            {
                if (targetThreadId is not null
                    && Equals(targetThreadId, span.GetTagItem("gen_ai.conversation.id")))
                    spans.Enqueue(span);
            }
        };
        ActivitySource.AddActivityListener(listener);

        var measurements = new ConcurrentQueue<(Instrument Instrument, double Value, KeyValuePair<string, object?>[] Tags)>();
        using var meter = new MeterListener();
        meter.InstrumentPublished = (instrument, owner) =>
        {
            if (instrument.Meter.Name == "DotCraft" && instrument.Name is
                "dotcraft.thread.count" or "dotcraft.turn.count" or "gen_ai.invoke_agent.duration")
                owner.EnableMeasurementEvents(instrument);
        };
        meter.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            if (MatchesCurrentTest()) measurements.Enqueue((instrument, value, tags.ToArray()));
        });
        meter.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            if (MatchesCurrentTest()) measurements.Enqueue((instrument, value, tags.ToArray()));
        });
        meter.Start();

        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "telemetry-test", WorkspacePath = host.WorkspacePath
        });
        targetThreadId = thread.Id;
        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("private prompt")]))
        {
        }

        var turn = Assert.Single(spans, span => span.OperationName == "invoke_agent");
        Assert.Equal(thread.Id, turn.GetTagItem("gen_ai.conversation.id"));
        Assert.Equal("telemetry-test", turn.GetTagItem("dotcraft.channel"));
        Assert.Equal("main", turn.GetTagItem("dotcraft.agent.type"));
        Assert.Equal("invoke_agent", turn.GetTagItem("gen_ai.operation.name"));
        Assert.Equal(true, turn.GetTagItem("gen_ai.agent.invocation.root"));
        Assert.Null(turn.GetTagItem("gen_ai.agent.name"));
        Assert.Equal(expectedStatus, turn.GetTagItem("dotcraft.turn.status"));
        Assert.Equal(fail ? ActivityStatusCode.Error : ActivityStatusCode.Unset, turn.Status);
        if (fail) Assert.NotNull(turn.GetTagItem("error.type"));

        var chat = Assert.Single(spans, span => span.OperationName.StartsWith("chat ", StringComparison.Ordinal)
            && span.GetTagItem("gen_ai.conversation.id") as string == thread.Id);
        Assert.Equal(turn.SpanId, chat.ParentSpanId);
        Assert.Equal(turn.GetTagItem("dotcraft.turn.id"), chat.GetTagItem("dotcraft.turn.id"));
        Assert.DoesNotContain(spans.SelectMany(span => span.TagObjects),
            tag => tag.Value is string text && text.Contains("private ", StringComparison.Ordinal));

        var threadCount = Assert.Single(measurements, entry => entry.Instrument.Name == "dotcraft.thread.count");
        Assert.Equal(1.0, threadCount.Value);
        Assert.Equal("{thread}", threadCount.Instrument.Unit);
        Assert.Equal(new[] { "dotcraft.agent.type", "dotcraft.channel" }, threadCount.Tags.Select(tag => tag.Key));
        var turnCount = Assert.Single(measurements, entry => entry.Instrument.Name == "dotcraft.turn.count");
        Assert.Equal(1.0, turnCount.Value);
        Assert.Equal("{turn}", turnCount.Instrument.Unit);
        var duration = Assert.Single(measurements, entry => entry.Instrument.Name == "gen_ai.invoke_agent.duration");
        Assert.Equal("s", duration.Instrument.Unit);
        Assert.True(duration.Value >= 0);
        var turnTags = turnCount.Tags.ToDictionary();
        Assert.Equal(expectedStatus, turnTags["dotcraft.turn.status"]);
        Assert.Equal("main", turnTags["dotcraft.agent.type"]);
        Assert.All(turnTags.Keys, key => Assert.Contains(key,
            new[] { "dotcraft.turn.status", "dotcraft.agent.type", "gen_ai.request.model" }));
        var durationTags = duration.Tags.ToDictionary();
        Assert.Equal("invoke_agent", durationTags["gen_ai.operation.name"]);
        Assert.Equal(true, durationTags["gen_ai.agent.invocation.root"]);
        Assert.Equal(fail, durationTags.ContainsKey("error.type"));
        Assert.All(turnTags, tag => Assert.Equal(tag.Value, durationTags[tag.Key]));
    }

    [Theory]
    [InlineData(false, TurnStatus.Failed)]
    [InlineData(true, TurnStatus.Cancelled)]
    public async Task InterruptedTurnRetainsKnownCost(bool cancel, TurnStatus expectedStatus)
    {
        using var host = new ContributionAgentHost("SessionTelemetryCost");
        using var client = new BilledResponseThenInterruptClient(cancel);
        var factory = host.CreateFactory(null, client);
        await using var store = new ThreadStore(host.WorkspacePath);
        var service = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "telemetry-test", WorkspacePath = host.WorkspacePath
        });
        var stopped = new TaskCompletionSource<Activity>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = span =>
            {
                if (span.OperationName == "invoke_agent" && Equals(thread.Id, span.GetTagItem("gen_ai.conversation.id")))
                    stopped.TrySetResult(span);
            }
        };
        ActivitySource.AddActivityListener(listener);

        var run = SubmitAsync();
        if (cancel)
        {
            await client.Billed.Task.WaitAsync(TimeSpan.FromSeconds(10));
            var activeTurn = Assert.Single((await service.GetThreadAsync(thread.Id)).Turns);
            await service.CancelTurnAsync(thread.Id, activeTurn.Id);
        }
        await run.WaitAsync(TimeSpan.FromSeconds(10));

        var turn = Assert.Single((await service.GetThreadAsync(thread.Id)).Turns);
        Assert.Equal(expectedStatus, turn.Status);
        Assert.Equal(0.25m, turn.TokenUsage?.CostUsd);
        var span = await stopped.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(0.25d, span.GetTagItem("dotcraft.cost_usd"));

        async Task SubmitAsync()
        {
            await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("test prompt")]))
            {
            }
        }
    }

    [Fact]
    public async Task SubmitInputAsync_IsolatesCallerExecutionContextWhilePreservingTelemetryParentSpan()
    {
        using var host = new ContributionAgentHost("SessionTelemetryIsolation");
        var ambient = new AsyncLocal<string?>();
        string? observedAmbient = "not-called";
        string? observedProviderThreadId = "not-called";
        ChannelSessionInfo? observedChannel = null;
        using var client = new ObservingChatClient(() =>
        {
            observedAmbient = ambient.Value;
            observedProviderThreadId = ProviderRequestContextScope.Current?.CurrentIdentity.CurrentThreadId;
            observedChannel = ChannelSessionScope.Current;
        });
        var factory = host.CreateFactory(null, client);
        await using var store = new ThreadStore(host.WorkspacePath);
        var service = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "telemetry-isolation-test",
            WorkspacePath = host.WorkspacePath
        });
        var stopped = new TaskCompletionSource<Activity>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = span =>
            {
                if (span.OperationName == "invoke_agent" && Equals(thread.Id, span.GetTagItem("gen_ai.conversation.id")))
                    stopped.TrySetResult(span);
            }
        };
        ActivitySource.AddActivityListener(listener);

        ambient.Value = "caller-turn-state";
        var callerIdentity = new ProviderConversationIdentity(
            "caller-thread",
            "caller-thread",
            ParentThreadId: null,
            ForkedFromThreadId: null,
            TurnId: "caller-turn",
            ContextWindowId: "caller-window",
            ProviderRequestKind.Turn,
            TurnStartedAtUnixMs: 0,
            ThreadSource: "main",
            SubagentKind: null);
        using var callerProviderScope = ProviderRequestContextScope.Push(new ProviderRequestContext(callerIdentity));
        using var callerChannelScope = ChannelSessionScope.Set(new ChannelSessionInfo
        {
            Channel = "feishu",
            DefaultDeliveryTarget = "chat_123"
        });
        using var parentActivity = new Activity("caller_span").Start();

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("isolated prompt")]))
        {
        }

        Assert.Null(observedAmbient);
        Assert.NotEqual("caller-thread", observedProviderThreadId);
        Assert.Equal("feishu", observedChannel?.Channel);
        Assert.Equal("chat_123", observedChannel?.DefaultDeliveryTarget);
        var turnSpan = await stopped.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(parentActivity.TraceId, turnSpan.TraceId);
        Assert.Equal(parentActivity.SpanId, turnSpan.ParentSpanId);
    }

    [Fact]
    public async Task CompactThreadAsync_PreservesCallerTelemetryParentWhileIsolatingAmbientState()
    {
        using var host = new ContributionAgentHost("SessionTelemetryCompactIsolation");
        var ambient = new AsyncLocal<string?>();
        string? observedAmbient = "not-called";
        ActivityContext? observedTurnParent = null;
        using var client = new ObservingChatClient(() =>
        {
            observedAmbient = ambient.Value;
            observedTurnParent = ModelCallTelemetry.TurnParent;
        });
        var factory = host.CreateFactory(null, client);
        await using var store = new ThreadStore(host.WorkspacePath);
        var service = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "telemetry-compact-test",
            WorkspacePath = host.WorkspacePath
        });
        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("initial prompt")]))
        {
        }

        observedAmbient = "not-called";
        observedTurnParent = null;
        ambient.Value = "caller-compact-state";
        using var parentActivity = new Activity("caller_compact_span").Start();

        var result = await service.CompactThreadAsync(thread.Id);

        Assert.Equal("partial", result.Outcome);
        Assert.Null(observedAmbient);
        Assert.Equal(parentActivity.TraceId, observedTurnParent?.TraceId);
        Assert.Equal(parentActivity.SpanId, observedTurnParent?.SpanId);
    }

    private sealed class ObservingChatClient(Action onRequest) : DelegatingChatClient(new ContributionChatClient("<summary>ok</summary>"))
    {
        public override Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            onRequest();
            return base.GetResponseAsync(messages, options, cancellationToken);
        }

        public override async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            onRequest();
            await foreach (var update in base.GetStreamingResponseAsync(messages, options, cancellationToken))
                yield return update;
        }
    }

    private sealed class BilledResponseThenInterruptClient(bool cancel) : DelegatingChatClient(new ContributionChatClient())
    {
        public TaskCompletionSource Billed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var billed = new ChatResponseUpdate(ChatRole.Assistant,
            [
                new TextContent("partial reply"),
                new UsageContent(new UsageDetails { InputTokenCount = 20, OutputTokenCount = 5 })
            ]);
            ProviderReportedCost.Attach(billed, 0.25m);
            yield return billed;

            Billed.TrySetResult();
            if (cancel)
                await Task.Delay(Timeout.Infinite, cancellationToken);

            throw new InvalidOperationException("provider failed");
        }
    }
}
