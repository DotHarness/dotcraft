using DotCraft.Contributions;
using DotCraft.Sessions;

namespace DotCraft.Tools;

/// <summary>
/// Evaluates whether DotCraft agent-control tools may be exposed for a context.
/// </summary>
public static class AgentControlToolPolicy
{
    /// <summary>
    /// Gets the canonical names of DotCraft agent-control tools.
    /// </summary>
    public static IReadOnlyList<string> AllToolNames { get; } =
    [
        nameof(AgentTools.SpawnAgent),
        nameof(AgentTools.SendMessage),
        nameof(AgentTools.ListAgents),
        nameof(BackgroundTaskTools.TaskStop)
    ];

    /// <summary>Returns true when a call needs Agent-control authority; <c>TaskStop</c> needs it only for Agent tasks.</summary>
    public static bool Governs(string toolName, string? taskId, IContributionView? contributions = null)
    {
        if (!string.Equals(toolName, nameof(BackgroundTaskTools.TaskStop), StringComparison.Ordinal))
            return AllToolNames.Contains(toolName, StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(taskId))
            return false;
        var trimmed = taskId.Trim();
        if (BackgroundTaskKinds.Of(trimmed) != BackgroundTaskKinds.Agent)
            return false;
        if (contributions is not null)
        {
            foreach (var kind in contributions.Resolve<IBackgroundTaskKind>())
            {
                if (!string.Equals(kind.Kind, BackgroundTaskKinds.Agent, StringComparison.Ordinal)
                    && kind.CanHandleTaskId(trimmed))
                {
                    return false;
                }
            }
        }
        return true;
    }
}
