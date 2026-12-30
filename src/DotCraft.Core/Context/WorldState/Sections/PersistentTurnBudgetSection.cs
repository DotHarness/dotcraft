using System.Globalization;
using System.Text.Json.Nodes;

namespace DotCraft.Context.WorldState;

public sealed record PersistentTurnBudget(
    string TurnId,
    DateTimeOffset Deadline,
    string CurrentTimeTool = PersistentTurnBudgetSection.DefaultCurrentTimeTool);

internal sealed class PersistentTurnBudgetSection : IWorldStateSection
{
    public const string SectionId = "persistent_turn_budget";
    public const string DefaultCurrentTimeTool = "clock__CurrentTime";

    private const string InstructionsKey = "instructions";
    private const string DeadlineKey = "deadline";

    private static readonly string InstructionsTemplate = EmbeddedPrompt.Read("persistent-turn-budget");

    public string Id => SectionId;

    // Consecutive Turns may start within the same clock second, so the Turn id is part of the fingerprint.
    public JsonNode? Snapshot(WorldStateContext context)
    {
        // An empty value would retire the budget a child sees in forked history.
        if (context.Thread.Source.SubAgent != null)
            return null;
        return context.PersistentTurnBudget is { } budget
            ? new JsonObject
            {
                [InstructionsKey] = WorldStateHash.Of(budget.TurnId + "\n" + RenderInstructions(budget)),
                [DeadlineKey] = WorldStateHash.Of(DeadlineMessage(budget))
            }
            : new JsonObject();
    }

    public string? RenderDiff(WorldStateContext context, PreviousSectionState previous)
    {
        previous.TryGetKnown(out var known);
        if (context.PersistentTurnBudget is not { } budget)
        {
            var previouslyShown = previous.Kind == PreviousSectionKind.Unknown || known?[InstructionsKey] != null;
            return previouslyShown ? "The previous reasoning budget and deadline no longer apply." : null;
        }

        var instructions = RenderInstructions(budget);
        var deadline = DeadlineMessage(budget);
        var sameBudget = known?[InstructionsKey]?.GetValue<string>()
            == WorldStateHash.Of(budget.TurnId + "\n" + instructions);
        return sameBudget
            ? $"<developer_instructions>{deadline} This replaces the previous task deadline.</developer_instructions>"
            : $"<developer_instructions>{instructions}</developer_instructions>\n\n{deadline}";
    }

    private static string RenderInstructions(PersistentTurnBudget budget)
    {
        var toolName = string.IsNullOrWhiteSpace(budget.CurrentTimeTool)
            ? DefaultCurrentTimeTool
            : budget.CurrentTimeTool;
        return InstructionsTemplate.Replace("{{ current_time_tool }}", toolName);
    }

    private static string DeadlineMessage(PersistentTurnBudget budget) =>
        $"The task deadline is {budget.Deadline.UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)} UTC.";
}
