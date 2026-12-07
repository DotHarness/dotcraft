using DotCraft.Sessions;

namespace DotCraft.Core.Telemetry;

internal readonly record struct TelemetryEventContext(
    string? ThreadId,
    string? TurnId,
    string? AgentType,
    string? ParentThreadId,
    string? Channel,
    string? Provider,
    string? Model,
    string? ReasoningEffort)
{
    internal static TelemetryEventContext FromThread(SessionThread thread, string? turnId) =>
        new(thread.Id, turnId, RuntimeTelemetry.AgentType(thread), thread.Source.SubAgent?.ParentThreadId,
            thread.OriginChannel, thread.Configuration?.ProviderId, thread.Configuration?.Model, null);

    internal void AddTo(List<KeyValuePair<string, object?>> attributes)
    {
        Add("gen_ai.conversation.id", ThreadId);
        Add("dotcraft.turn.id", TurnId);
        Add("dotcraft.agent.type", AgentType);
        Add("dotcraft.parent_thread.id", ParentThreadId);
        Add("dotcraft.channel", Channel);
        Add("gen_ai.provider.name", Provider);
        Add("gen_ai.request.model", Model);
        Add("dotcraft.reasoning.effort", ReasoningEffort);

        void Add(string key, string? value)
        {
            if (!string.IsNullOrEmpty(value))
                attributes.Add(new(key, value));
        }
    }
}
