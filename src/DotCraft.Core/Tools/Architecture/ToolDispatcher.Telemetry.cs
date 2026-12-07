using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Core.Telemetry;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Tools;

public sealed partial class ToolDispatcher
{
    private static readonly Counter<long> ToolCallCount =
        RuntimeTelemetry.Meter.CreateCounter<long>("dotcraft.tool.call.count", "{call}");
    private static readonly Histogram<double> ToolCallDuration =
        RuntimeTelemetry.Meter.CreateHistogram<double>("dotcraft.tool.call.duration", "s");

    private async ValueTask<ToolExecutionResult> DispatchObservedAsync(
        EffectiveToolSnapshot snapshot,
        ToolRegistration registration,
        JsonObject arguments,
        ToolInvocationRequest request,
        ITelemetryEventSink? eventSink,
        CancellationToken cancellationToken)
    {
        var name = registration.Definition.Name.ToString();
        var source = ToolUsageSource.FromProvenance(registration.Definition.Provenance);
        var started = Stopwatch.GetTimestamp();
        using var activity = StartToolActivity(name, source, request);
        ToolExecutionResult? result = null;
        var errorType = ToolErrorCodes.ExecutionFailed;
        try
        {
            result = await DispatchRegisteredAsync(snapshot, registration, arguments, request, cancellationToken, eventSink)
                .ConfigureAwait(false);
            errorType = result.Error?.Code ?? ToolErrorCodes.ExecutionFailed;
            return result;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            errorType = ToolErrorCodes.Cancelled;
            throw;
        }
        finally
        {
            var success = result?.Success == true;
            if (!success)
                activity?.SetStatus(ActivityStatusCode.Error).SetTag("error.type", errorType);

            var elapsed = Stopwatch.GetElapsedTime(started);
            TagList tags = new()
            {
                { "gen_ai.tool.name", name },
                { "dotcraft.tool.source", source },
                { "dotcraft.success", success }
            };
            ToolCallCount.Add(1, tags);
            ToolCallDuration.Record(elapsed.TotalSeconds, tags);

            if (eventSink is not null)
            {
                activity?.SetEndTime(DateTime.UtcNow);
                WriteToolResult(eventSink, request, name, source, arguments, result,
                    success, elapsed, success ? null : errorType);
            }
        }
    }

    private static void WriteToolResult(
        ITelemetryEventSink sink, ToolInvocationRequest request, string name, string source,
        JsonObject arguments, ToolExecutionResult? result, bool success, TimeSpan elapsed, string? error)
    {
        string? serializedArguments;
        try
        {
            serializedArguments = arguments.ToJsonString();
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or NotSupportedException)
        {
            serializedArguments = null;
        }

        var output = result?.SourceContent ?? (result?.SourceContentItems is { } items
            ? string.Join("\n", items.OfType<TextContent>().Select(static item => item.Text))
            : string.Empty);
        RuntimeTelemetry.WriteEvent(sink,
            ToolInvocationScope.GetEventContext(request.ThreadId, request.TurnId, request.IsSubagent, request.ParentThreadId),
            "dotcraft.tool_result",
            new("tool_name", name),
            new("tool_source", source),
            new("call_id", request.CallId),
            new("success", success),
            new("duration_ms", elapsed.TotalMilliseconds),
            new("result_size_bytes", Encoding.UTF8.GetByteCount(output)),
            new("error", error),
            new("tool_arguments", serializedArguments),
            new("tool_output", output));
    }

    private static Activity? StartToolActivity(string name, string source, ToolInvocationRequest request)
    {
        var activity = RuntimeTelemetry.Activities.StartActivity(
            $"execute_tool {name}", ActivityKind.Internal, RuntimeTelemetry.TurnActivityContext.GetValueOrDefault());
        if (activity is null)
            return null;

        RuntimeTelemetry.ApplyCommon(activity);
        if (activity.GetTagItem("gen_ai.conversation.id") is null)
        {
            activity
                .SetTag("gen_ai.conversation.id", request.ThreadId)
                .SetTag("dotcraft.turn.id", request.TurnId)
                .SetTag("dotcraft.agent.type", request.IsSubagent ? "subagent" : "main")
                .SetTag("dotcraft.parent_thread.id", request.ParentThreadId);
        }

        activity
            .SetTag("gen_ai.operation.name", "execute_tool")
            .SetTag("gen_ai.tool.name", name)
            .SetTag("gen_ai.tool.call.id", request.CallId)
            .SetTag("gen_ai.tool.type", "function")
            .SetTag("dotcraft.tool.source", source);
        return activity;
    }
}
