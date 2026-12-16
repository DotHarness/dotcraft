using DotCraft.GeneratedTools.Core;
using DotCraft.Memory;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Tools;

/// <summary>Contributes Plan and user-input tools through the unified source/runtime path.</summary>
public sealed class ModeSupplementalToolSource(
    PlanStore? planStore,
    Action<string, StructuredPlan>? onPlanUpdated = null) : AIFunctionToolSource
{
    /// <inheritdoc />
    public override string SourceId => "mode-native";

    /// <inheritdoc />
    public override int Priority => 20;

    /// <inheritdoc />
    protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
    {
        if (planStore != null)
        {
            var planTools = new PlanTools(planStore, TracingChatClient.GetActiveSessionKey, onPlanUpdated);
            foreach (var function in GeneratedToolFunctions.All(planTools))
                yield return function;
        }

        if (context.ThreadKind is not (ToolPlanningThreadKind.Internal or ToolPlanningThreadKind.SubAgentChild))
        {
            var userInputTools = new RequestUserInputTools();
            yield return GeneratedToolFunctions.RequestUserInputTools_RequestUserInput(userInputTools);
        }
    }

    /// <inheritdoc />
    protected override ToolExposure GetExposure(AIFunction function, ToolPlanningContext context) =>
        function.Name is nameof(RequestUserInputTools.RequestUserInput) or nameof(PlanTools.TodoWrite)
            ? ToolExposure.DirectModelOnly
            : ToolExposure.Direct;
}
