using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Channels;
using DotCraft.Contributions;
using DotCraft.Mcp;
using DotCraft.Memory;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;

namespace DotCraft.Context.WorldState;

/// <summary>
/// <see cref="Id"/> is persisted in rollouts and must stay stable. A snapshot must not carry values that
/// move on their own, such as elapsed time, and <see cref="RenderDiff"/> runs only when it changes.
/// </summary>
public interface IWorldStateSection : IContributionContract
{
    string Id { get; }

    /// <summary>
    /// Comparison state for this turn, or <c>null</c> when its facts are unavailable, which skips the section
    /// and keeps the baseline the model was last shown. It must not serialize to JSON null.
    /// </summary>
    JsonNode? Snapshot(WorldStateContext context);

    string? RenderDiff(WorldStateContext context, PreviousSectionState previous);
}

public sealed record WorldStateContext
{
    public required SessionThread Thread { get; init; }

    public AgentModeManager? ModeManager { get; init; }

    public string? WorkspacePath { get; init; }

    public IReadOnlyList<string> WorkspaceRoots { get; init; } = [];

    public string? AgentInstructions { get; init; }

    /// <summary>Composes the context clients bound to the Thread, or <c>null</c> when the Thread owns no binding.</summary>
    public Func<string>? ClientContext { get; init; }

    public bool HasActivePlan { get; init; }

    public ThreadGoal? ThreadGoal { get; init; }

    public string? PersistentModeInstructions { get; init; }

    public PersistentTurnBudget? PersistentTurnBudget { get; init; }

    public string? SessionStartHookContext { get; init; }

    /// <summary>The Thread's memory store, or <c>null</c> when the Thread does not use memory.</summary>
    public MemoryStore? MemoryStore { get; init; }

    public MemoryStore? PersonalMemoryStore { get; init; }

    /// <summary>The stores attached beside <see cref="MemoryStore"/>, empty when the Thread does not use memory.</summary>
    public IReadOnlyList<AttachedMemoryStore> AttachedMemoryStores { get; init; } = [];

    /// <summary>Reads the skills the Thread may use, or <c>null</c> when it composes no skill context.</summary>
    public Func<IReadOnlyList<SkillCatalogEntry>>? Skills { get; init; }

    /// <summary>Whether the <c>SkillView</c> tool is available to the model. When false, the skills catalog includes file paths as a <c>ReadFile</c> fallback.</summary>
    public bool SkillViewAvailable { get; init; } = true;

    /// <summary>Effective model context window in tokens, used to scale context-proportional budgets such as the skills catalog.</summary>
    public int? ContextWindowTokens { get; init; }

    /// <summary>The SubAgent model choices, or <c>null</c> when the Thread cannot spawn.</summary>
    public SubAgentModelCatalogSnapshot? SubAgentModels { get; init; }

    /// <summary>The MCP servers that contribute no tools to the current Turn, or <c>null</c> when the Thread uses no MCP.</summary>
    public IReadOnlyList<UnavailableMcpServer>? UnavailableMcpServers { get; init; }

    public IReadOnlyList<DeferredToolNamespaceCatalogEntry>? DeferredTools { get; init; }

    /// <summary>The client surface that submitted the current Turn, or <c>null</c> when no client did.</summary>
    public ClientSurface? ClientSurface { get; init; }
}

public enum PreviousSectionKind
{
    /// <summary>No baseline entry, and retained history holds no item for this section.</summary>
    Absent,

    /// <summary>Retained history holds an item for this section, but its snapshot is unavailable.</summary>
    Unknown,

    /// <summary>The exact previous snapshot is available.</summary>
    Known
}

public readonly record struct PreviousSectionState(PreviousSectionKind Kind, JsonNode? Value)
{
    public static PreviousSectionState Absent { get; } = new(PreviousSectionKind.Absent, null);

    public static PreviousSectionState Unknown { get; } = new(PreviousSectionKind.Unknown, null);

    public static PreviousSectionState Known(JsonNode value) => new(PreviousSectionKind.Known, value);

    /// <summary>Separates a first-time render from a replacement or a retraction.</summary>
    public bool MayBeShown => Kind != PreviousSectionKind.Absent;

    public bool TryGetKnown(out JsonNode value)
    {
        value = Value!;
        return Kind == PreviousSectionKind.Known && Value != null;
    }
}
