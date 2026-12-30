using System.Text.Json.Nodes;

namespace DotCraft.Context.WorldState;

internal sealed class PersistentModeSection : IWorldStateSection
{
    public const string SectionId = "persistent_mode";

    private const string FingerprintKey = "instructions";

    private const string ReplacementNotice =
        "These persistent-mode instructions replace all previously provided persistent-mode instructions.";

    private const string RemovalNotice = "The previously provided persistent-mode instructions no longer apply.";

    public static readonly string Instructions = EmbeddedPrompt.Read("persistent-mode");

    public string Id => SectionId;

    // Keep an object: JSON null would delete the section and lose that the instructions were shown.
    public JsonNode Snapshot(WorldStateContext context) =>
        context.PersistentModeInstructions is { } text
            ? new JsonObject { [FingerprintKey] = WorldStateHash.Of(text) }
            : new JsonObject();

    public string? RenderDiff(WorldStateContext context, PreviousSectionState previous)
    {
        var previouslyShown = previous.Kind == PreviousSectionKind.Unknown
            || previous.TryGetKnown(out var known) && known[FingerprintKey] != null;
        if (context.PersistentModeInstructions is not { } text)
            return previouslyShown ? Wrap(RemovalNotice) : null;
        var body = previouslyShown ? $"{ReplacementNotice}\n\n{text}" : text;
        return Wrap(body);
    }

    private static string Wrap(string body) => $"<persistent_mode>\n{body}\n</persistent_mode>";
}
