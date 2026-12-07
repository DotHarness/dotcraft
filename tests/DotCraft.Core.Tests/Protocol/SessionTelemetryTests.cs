using System.Collections.Concurrent;
using System.Diagnostics;
using System.Diagnostics.Metrics;
using DotCraft.Agents;
using DotCraft.Sessions;
using DotCraft.Tests.Contributions;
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
        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = span =>
            {
                if (testContext.Value) spans.Enqueue(span);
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
            if (testContext.Value) measurements.Enqueue((instrument, value, tags.ToArray()));
        });
        meter.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            if (testContext.Value) measurements.Enqueue((instrument, value, tags.ToArray()));
        });
        meter.Start();

        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "telemetry-test", WorkspacePath = host.WorkspacePath
        });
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
}
