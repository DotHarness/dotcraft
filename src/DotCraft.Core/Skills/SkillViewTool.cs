using System.ComponentModel;
using System.Diagnostics.Metrics;
using DotCraft.Core.Telemetry;
using DotCraft.Sessions;
using DotCraft.Tools;
using DotCraft.Tracing;

namespace DotCraft.Skills;

/// <summary>
/// Agent-facing tool for loading a skill's instructions.
/// </summary>
public sealed class SkillViewTool(
    SkillsLoader skillsLoader,
    TraceCollector? traceCollector = null)
{
    private const string SkillViewDescription = "Load the instructions for a listed skill.";
    private static readonly Counter<long> SkillInvocationCount =
        RuntimeTelemetry.Meter.CreateCounter<long>("dotcraft.skill.invocation.count", "{invocation}");

    /// <summary>
    /// Loads a skill's <c>SKILL.md</c> body.
    /// </summary>
    [GeneratedTool]
    [ToolPresentation("core.skill-view")]
    [Description(SkillViewDescription)]
    public string SkillView(
        [Description("Skill name.")]
        string name)
    {
        if (string.IsNullOrWhiteSpace(name))
            return "Skill name is required.";

        var skill = skillsLoader.LoadSkillBody(name.Trim());
        if (skill == null)
            return $"Skill '{name}' not found.";

        if ((SkillInvocationCount.Enabled || RuntimeTelemetry.EventSink is not null)
            && ToolExecutionRuntimeScope.Current is { } turn)
        {
            var invocationType = turn.WasSkillExplicitlyReferenced(skill.Name) ? "explicit" : "implicit";
            SkillInvocationCount.Add(1,
                new("dotcraft.skill.name", skill.Name),
                new("dotcraft.skill.source", skill.Source),
                new("dotcraft.invocation_type", invocationType));

            if (RuntimeTelemetry.EventSink is not null)
            {
                RuntimeTelemetry.WriteEvent("dotcraft.skill_invocation",
                    new("skill.name", skill.Name),
                    new("skill.source", skill.Source),
                    new("skill.plugin_id", skill.PluginId),
                    new("invocation_type", invocationType));
            }
        }

        // An agent loading a skill counts as a skill use for the Profile metrics (spec §27A.5),
        // alongside user-typed `$name` references. Keyed by the trace session (the active thread).
        var sessionKey = TracingChatClient.CurrentSessionKey ?? TracingChatClient.GetActiveSessionKey();
        if (!string.IsNullOrEmpty(sessionKey))
            traceCollector?.RecordSkillReferenced(
                sessionKey!,
                skill.Name,
                ToolUsageSource.FromSkill(skill.Source, skill.PluginId));

        return skill.Instructions;
    }
}
