using DotCraft.Core.Telemetry;

namespace DotCraft.Tools;

internal static class ToolInvocationScope
{
    private static readonly AsyncLocal<Handle?> Value = new();

    public static ToolInvocationContext? Current => Value.Value?.Context;

    public static IDisposable Enter(ToolInvocationContext context, ITelemetryEventSink? eventSink = null)
    {
        var previous = Value.Value;
        if (eventSink is null && previous is not null && previous.Context == context)
            eventSink = previous.EventSink;
        return Value.Value = new Handle(context, eventSink, previous);
    }

    internal static void ReportApproval(bool approved, string source)
    {
        if (Value.Value is not { Context: var invocation } scope
            || (scope.EventSink ?? RuntimeTelemetry.EventSink) is not { IsEnabled: true } sink)
        {
            return;
        }

        RuntimeTelemetry.WriteEvent(sink,
            GetEventContext(invocation.ThreadId, invocation.TurnId, invocation.IsSubagent, invocation.ParentThreadId),
            "dotcraft.tool_decision",
            new("tool_name", invocation.ToolName.ToString()),
            new("call_id", invocation.CallId),
            new("decision", approved ? "approved" : "denied"),
            new("source", source));
    }

    internal static TelemetryEventContext GetEventContext(
        string threadId, string? turnId, bool isSubagent, string? parentThreadId) =>
        RuntimeTelemetry.EventContext is { } context && context.ThreadId == threadId && context.TurnId == turnId
            ? context
            : new(threadId, turnId, isSubagent ? "subagent" : "main", parentThreadId, null, null, null, null);

    private sealed class Handle(ToolInvocationContext context, ITelemetryEventSink? eventSink, Handle? previous) : IDisposable
    {
        public ToolInvocationContext Context => context;
        public ITelemetryEventSink? EventSink => eventSink;

        public void Dispose() => Value.Value = previous;
    }
}
