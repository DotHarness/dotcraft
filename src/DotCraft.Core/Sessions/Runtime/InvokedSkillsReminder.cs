using System.Text.Json.Nodes;
using DotCraft.Skills;

namespace DotCraft.Sessions;

internal static class InvokedSkillsReminder
{
    public const string Kind = "invoked_skills";
    public const string ToolName = "SkillView";

    private const int CharsPerToken = 4;
    private const int MaxCharsPerSkill = 5_000 * CharsPerToken;
    private const int MaxChars = 25_000 * CharsPerToken;

    private const string TruncationMarker =
        "\n\n[Skill text cut here. Read SKILL.md in its base directory for the rest.]";

    private const string Heading = """
        ## Loaded skills
        You loaded these skills before the conversation was compacted. Keep following their guidelines where they still apply. Do not start them over or repeat setup they already did, such as creating files or schedules.
        """;

    public static IReadOnlyList<string> LoadedNames(IReadOnlyCollection<SessionItem> items)
    {
        var succeeded = items
            .Select(static item => item.Payload)
            .OfType<ToolResultPayload>()
            .Where(static result => result.Success)
            .Select(static result => result.CallId)
            .ToHashSet(StringComparer.Ordinal);
        return items
            .Select(item => item.Payload is ToolCallPayload { Namespace: null, ToolName: ToolName } call
                && succeeded.Contains(call.CallId)
                && call.Arguments?["name"] is JsonValue value
                && value.TryGetValue<string>(out var name)
                    ? name.Trim()
                    : null)
            .OfType<string>()
            .Reverse()
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    public static string? Render(IEnumerable<SkillsLoader.LoadedSkill> skills)
    {
        var remaining = MaxChars;
        var parts = new List<string>();
        foreach (var skill in skills)
        {
            var text = skill.Instructions;
            if (text.Length > MaxCharsPerSkill)
                text = text[..(MaxCharsPerSkill - TruncationMarker.Length)] + TruncationMarker;
            if (text.Length > remaining)
                continue;
            remaining -= text.Length;
            parts.Add($"### Skill: {skill.Name}\n\n{text}");
        }

        return parts.Count == 0 ? null : $"{Heading}\n\n{string.Join("\n\n---\n\n", parts)}";
    }
}
