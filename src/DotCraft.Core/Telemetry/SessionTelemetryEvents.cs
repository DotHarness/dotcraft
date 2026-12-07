using DotCraft.Sessions;

namespace DotCraft.Core.Telemetry;

internal static class SessionTelemetryEvents
{
    internal static void Write(ITelemetryEventSink sink, SessionThread thread, SessionEvent evt, bool liveTurn)
    {
        if (evt.EventType != SessionEventType.ThreadCreated
            && (!liveTurn || (evt.UserInputCounts is null && evt.EventType is not
                (SessionEventType.TurnCompleted or SessionEventType.TurnFailed or SessionEventType.TurnCancelled))))
            return;

        var context = RuntimeTelemetry.EventContext is { } current
            && current.ThreadId == evt.ThreadId && current.TurnId == evt.TurnId
            ? current
            : TelemetryEventContext.FromThread(thread, evt.TurnId);

        if (evt.EventType == SessionEventType.ThreadCreated)
        {
            RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.thread_started",
                new KeyValuePair<string, object?>("fork", thread.ForkedFromId is not null));
            return;
        }

        if (evt.UserInputCounts is { } counts && evt.ItemPayload?.AsUserMessage is { } input)
        {
            RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.user_prompt",
                new("prompt_length", input.Text.Length), new("text_input_count", counts.Text),
                new("image_input_count", counts.Images), new("prompt", input.Text));
        }
        else if (evt.TurnPayload is { } turn)
        {
            if (!ThreadVisibility.IsInternal(thread)
                && turn.Items.LastOrDefault(static item => item.AsAgentMessage is
                    { Phase: AgentMessagePhases.FinalAnswer, DeliveryMode: not "async" }) is { } final)
            {
                var response = final.AsAgentMessage!.Text;
                RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.agent_response",
                    new("item.id", final.Id), new("response_length", response.Length), new("response", response));
            }

            var usage = turn.TokenUsage;
            RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.turn_completed",
                new("status", turn.Status.ToString().ToLowerInvariant()),
                new("duration_ms", (long)((turn.CompletedAt ?? evt.Timestamp) - turn.StartedAt).TotalMilliseconds),
                new("input_tokens", usage?.InputTokens ?? 0L),
                new("output_tokens", usage?.OutputTokens ?? 0L),
                new("cached_input_tokens", usage?.CachedInputTokens ?? 0L),
                new("cache_write_input_tokens", usage?.CacheWriteInputTokens ?? 0L),
                new("reasoning_output_tokens", usage?.ReasoningOutputTokens ?? 0L),
                new("cost_usd", (double?)usage?.CostUsd),
                new("tool_call_count", RuntimeTelemetry.ToolCalls));
        }
    }
}
