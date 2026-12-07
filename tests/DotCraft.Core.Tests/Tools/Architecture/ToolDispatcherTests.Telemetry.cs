using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Core.Telemetry;
using DotCraft.Sessions;
using DotCraft.Tests.Telemetry;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Core.Tests.Tools.Architecture;

public sealed partial class ToolDispatcherTests
{
    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task DispatchAsync_ReportsOneResultWithOriginalTextAndSafeErrorCode(bool inTurn, bool success)
    {
        const string output = "private 😀 tool output";
        var sink = new RecordingTelemetryEventSink();
        var thread = new SessionThread { Id = "event-thread", OriginChannel = "cli" };
        var turn = new SessionTurn { Id = "event-turn", ThreadId = thread.Id, StartedAt = DateTimeOffset.UtcNow };
        using var turnScope = inTurn ? RuntimeTelemetry.BeginTurn(thread, turn, sink) : null;
        var name = new ToolName("test", "Result");
        var registration = Registration(name, new DelegateRuntime((_, _) => success
            ? ToolExecutionResult.Succeeded(output)
            : throw new InvalidOperationException("private exception message")), kind: ToolSourceKind.PluginNative);
        var snapshot = new EffectiveToolSnapshotBuilder().Build([registration], revision: 1);
        var dispatcher = new ToolDispatcher(resultNormalizer: new DefaultToolResultNormalizer(maxModelContentCharacters: 4),
            telemetrySink: sink);
        var result = await dispatcher.DispatchAsync(snapshot, name, new JsonObject { ["arg"] = "private argument" },
            new ToolInvocationRequest(thread.Id, inTurn ? turn.Id : null, "result-call", ToolInvocationAudience.Model));

        Assert.Equal(success, result.Success);
        Assert.Equal(inTurn ? 1 : 0, RuntimeTelemetry.ToolCalls);
        var record = Assert.Single(sink.Events);
        Assert.Equal("dotcraft.tool_result", record.Name);
        Assert.Equal(thread.Id, record.Fields["gen_ai.conversation.id"]);
        Assert.Equal(inTurn ? turn.Id : null, record.Fields.GetValueOrDefault("dotcraft.turn.id"));
        Assert.Equal("test.Result", record.Fields["tool_name"]);
        Assert.Equal("plugin:source-test.Result", record.Fields["tool_source"]);
        Assert.Equal("result-call", record.Fields["call_id"]);
        Assert.Equal(success, record.Fields["success"]);
        Assert.True(Assert.IsType<double>(record.Fields["duration_ms"]) >= 0);
        Assert.Equal(success ? Encoding.UTF8.GetByteCount(output) : 0, record.Fields["result_size_bytes"]);
        Assert.Equal(success ? null : ToolErrorCodes.ExecutionFailed, record.Fields.GetValueOrDefault("error"));
        Assert.Equal("""{"arg":"private argument"}""", record.Fields["tool_arguments"]);
        Assert.Equal(success ? output : "", record.Fields["tool_output"]);
        Assert.DoesNotContain("private exception message", string.Join(" ", record.Fields.Values));
        if (success)
            Assert.NotEqual(output, result.Content);
    }

    [Theory]
    [InlineData("completed", ToolSourceKind.CoreNative, "builtin", null)]
    [InlineData("denied", ToolSourceKind.RuntimeDynamic, "client", ToolErrorCodes.ApprovalRejected)]
    [InlineData("cancelled", ToolSourceKind.PluginNative, "plugin:source-telemetry.cancelled", ToolErrorCodes.Cancelled)]
    [InlineData("failed", ToolSourceKind.Mcp, "mcp:source-telemetry.failed", ToolErrorCodes.ExecutionFailed)]
    public async Task DispatchAsync_RecordsMetadataAndParentsToTurnInsteadOfAmbientModel(
        string outcome, ToolSourceKind kind, string expectedSource, string? errorType)
    {
        const string callId = "telemetry-call";
        var name = new ToolName("telemetry", outcome);
        var canonicalName = name.ToString();
        var operation = $"execute_tool {canonicalName}";
        using var cancellation = new CancellationTokenSource();
        var registration = Registration(name, new DelegateRuntime((_, _) => outcome switch
        {
            "failed" => throw new InvalidOperationException("private runtime error"),
            "cancelled" => throw new OperationCanceledException("private cancellation detail", cancellation.Token),
            _ => ToolExecutionResult.Succeeded("private tool output")
        }), kind: kind, policyHints: new(RequiresApproval: outcome == "denied"));
        var snapshot = new EffectiveToolSnapshotBuilder().Build([registration], revision: 1);
        if (outcome == "cancelled")
            cancellation.Cancel();

        Activity? span = null;
        using var activities = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = activity =>
            {
                if (activity.OperationName == operation)
                    span = activity;
            }
        };
        ActivitySource.AddActivityListener(activities);

        var measurements = new List<(Instrument Instrument, double Value, Dictionary<string, object?> Tags)>();
        using var metrics = new MeterListener
        {
            InstrumentPublished = (instrument, listener) =>
            {
                if (instrument.Meter.Name == "DotCraft"
                    && instrument.Name is "dotcraft.tool.call.count" or "dotcraft.tool.call.duration")
                {
                    listener.EnableMeasurementEvents(instrument);
                }
            }
        };
        metrics.SetMeasurementEventCallback<long>((instrument, value, tags, _) => Record(instrument, value, tags));
        metrics.SetMeasurementEventCallback<double>((instrument, value, tags, _) => Record(instrument, value, tags));
        metrics.Start();

        var thread = new SessionThread { Id = "telemetry-thread", OriginChannel = "cli" };
        var turn = new SessionTurn { Id = "telemetry-turn", ThreadId = thread.Id, StartedAt = DateTimeOffset.UtcNow };
        using var turnScope = RuntimeTelemetry.BeginTurn(thread, turn);
        turnScope.SetModel("test-provider", "test-model", reasoning: null);
        using var model = new Activity("chat test-model").Start();
        var result = await new ToolDispatcher().DispatchAsync(snapshot, name,
            new JsonObject { ["private-arg"] = "private tool argument" },
            new ToolInvocationRequest(thread.Id, turn.Id, callId, ToolInvocationAudience.Model), cancellation.Token);

        Assert.Equal(errorType is null, result.Success);
        Assert.NotNull(turnScope.Activity);
        Assert.NotNull(span);
        Assert.Equal(turnScope.Activity!.SpanId, span.ParentSpanId);
        Assert.NotEqual(model.SpanId, span.ParentSpanId);
        Assert.Equal(turnScope.Activity.TraceId, span.TraceId);
        Assert.Equal(result.Success ? ActivityStatusCode.Unset : ActivityStatusCode.Error, span.Status);
        Assert.Null(span.StatusDescription);
        Assert.Empty(span.Events);
        var spanTags = span.TagObjects.ToDictionary(pair => pair.Key, pair => pair.Value);
        Assert.Equal(errorType is null ? 11 : 12, spanTags.Count);
        Assert.Equal(thread.Id, spanTags["gen_ai.conversation.id"]);
        Assert.Equal(turn.Id, spanTags["dotcraft.turn.id"]);
        Assert.Equal("main", spanTags["dotcraft.agent.type"]);
        Assert.Equal("cli", spanTags["dotcraft.channel"]);
        Assert.Equal("test-provider", spanTags["gen_ai.provider.name"]);
        Assert.Equal("test-model", spanTags["gen_ai.request.model"]);
        Assert.Equal("execute_tool", spanTags["gen_ai.operation.name"]);
        Assert.Equal(canonicalName, spanTags["gen_ai.tool.name"]);
        Assert.Equal(callId, spanTags["gen_ai.tool.call.id"]);
        Assert.Equal("function", spanTags["gen_ai.tool.type"]);
        Assert.Equal(expectedSource, spanTags["dotcraft.tool.source"]);
        Assert.Equal(errorType, spanTags.GetValueOrDefault("error.type"));

        Assert.Equal(2, measurements.Count);
        var count = Assert.Single(measurements, item => item.Instrument.Name == "dotcraft.tool.call.count");
        Assert.IsType<Counter<long>>(count.Instrument);
        Assert.Equal("{call}", count.Instrument.Unit);
        Assert.Equal(1, count.Value);
        var duration = Assert.Single(measurements, item => item.Instrument.Name == "dotcraft.tool.call.duration");
        Assert.IsType<Histogram<double>>(duration.Instrument);
        Assert.Equal("s", duration.Instrument.Unit);
        Assert.True(duration.Value > 0);
        Assert.All(measurements, item =>
        {
            Assert.Equal(3, item.Tags.Count);
            Assert.Equal(canonicalName, item.Tags["gen_ai.tool.name"]);
            Assert.Equal(expectedSource, item.Tags["dotcraft.tool.source"]);
            Assert.Equal(result.Success, item.Tags["dotcraft.success"]);
        });

        void Record(Instrument instrument, double value, ReadOnlySpan<KeyValuePair<string, object?>> tags)
        {
            var attributes = tags.ToArray().ToDictionary(pair => pair.Key, pair => pair.Value);
            if (Equals(attributes.GetValueOrDefault("gen_ai.tool.name"), canonicalName))
                measurements.Add((instrument, value, attributes));
        }
    }
}
