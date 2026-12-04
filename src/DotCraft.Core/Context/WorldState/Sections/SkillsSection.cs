using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Skills;

namespace DotCraft.Context.WorldState;

/// <summary>A change restates the whole catalog, which replaces the one shown before it.</summary>
internal sealed class SkillsSection : IWorldStateSection
{
    public const string SectionId = "skills";

    internal const int MaxEntryDescriptionChars = 250;
    internal const int FallbackBudgetChars = 8_000;
    internal const int MinTruncatedDescriptionChars = 20;
    private const double ContextBudgetRatio = 0.01;
    private const int CharsPerToken = 4;

    private const string Heading = "## Skills";

    public string Id => SectionId;

    public JsonNode? Snapshot(WorldStateContext context)
    {
        if (context.Skills is not { } read)
            return new JsonObject();

        var budgetChars = ResolveBudgetChars(context.ContextWindowTokens);
        var entries = new JsonObject();
        foreach (var skill in read())
        {
            var locationPart = context.SkillViewAvailable ? string.Empty : skill.Location;
            entries[skill.Name] = WorldStateHash.Of(
                $"{skill.Description}\n{locationPart}\n{skill.AlwaysLoaded}\n{context.SkillViewAvailable}\n{budgetChars}");
        }

        // Keep an object even when nothing is listed, so an empty catalog stays distinct from an absent one.
        return new JsonObject { ["skills"] = entries };
    }

    public string? RenderDiff(WorldStateContext context, PreviousSectionState previous)
    {
        if (context.Skills is not { } read)
            return null;

        var skills = read();
        var previouslyListed = previous.Kind switch
        {
            PreviousSectionKind.Known => previous.Value?["skills"] is JsonObject { Count: > 0 },
            PreviousSectionKind.Unknown => true,
            _ => false
        };
        if (skills.Count == 0)
            return previouslyListed ? $"{Heading}\nNo skills are available now." : null;

        var text = new StringBuilder(Heading).Append('\n');
        if (previouslyListed)
            text.Append("This list replaces any skills list shown earlier.\n\n");

        var budgetChars = ResolveBudgetChars(context.ContextWindowTokens);
        AppendCatalogEntries(text, skills, context.SkillViewAvailable, budgetChars);
        return text.ToString();
    }

    internal static int ResolveBudgetChars(int? contextWindowTokens) =>
        contextWindowTokens is > 0
            ? Math.Max(1, (int)(contextWindowTokens.Value * ContextBudgetRatio * CharsPerToken))
            : FallbackBudgetChars;

    private static void AppendCatalogEntries(
        StringBuilder text,
        IReadOnlyList<SkillCatalogEntry> skills,
        bool skillViewAvailable,
        int budgetChars)
    {
        var prefixes = new string[skills.Count];
        var descriptions = new string[skills.Count];
        var fullLength = 0;
        var lineOverhead = 0;

        for (var i = 0; i < skills.Count; i++)
        {
            var skill = skills[i];
            var prefix = FormatEntryPrefix(skill, skillViewAvailable);
            var description = Truncate(NormalizeSingleLine(skill.Description), MaxEntryDescriptionChars);
            prefixes[i] = prefix;
            descriptions[i] = description;

            var newlineChars = i + 1 < skills.Count ? 1 : 0;
            var entryOverhead = 2 + prefix.Length + 2 + newlineChars;
            lineOverhead += entryOverhead;
            fullLength += entryOverhead + description.Length;
        }

        if (fullLength <= budgetChars)
        {
            for (var i = 0; i < skills.Count; i++)
            {
                if (i > 0)
                    text.Append('\n');
                text.Append("- ").Append(prefixes[i]).Append(": ").Append(descriptions[i]);
            }

            return;
        }

        var perEntryDescriptionBudget = (budgetChars - lineOverhead) / skills.Count;
        if (perEntryDescriptionBudget >= MinTruncatedDescriptionChars)
        {
            for (var i = 0; i < skills.Count; i++)
            {
                if (i > 0)
                    text.Append('\n');
                text.Append("- ")
                    .Append(prefixes[i])
                    .Append(": ")
                    .Append(Truncate(descriptions[i], perEntryDescriptionBudget));
            }

            return;
        }

        for (var i = 0; i < skills.Count; i++)
        {
            if (i > 0)
                text.Append('\n');
            text.Append("- ").Append(prefixes[i]);
        }
    }

    private static string FormatEntryPrefix(SkillCatalogEntry skill, bool skillViewAvailable)
    {
        if (skillViewAvailable)
            return skill.AlwaysLoaded ? $"{skill.Name} (always)" : skill.Name;

        return skill.AlwaysLoaded
            ? $"{skill.Name} (always, {skill.Location})"
            : $"{skill.Name} ({skill.Location})";
    }

    private static string NormalizeSingleLine(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return string.Empty;

        var sb = new StringBuilder(value.Length);
        var inWhitespace = false;
        foreach (var ch in value.Trim())
        {
            if (char.IsWhiteSpace(ch))
            {
                if (!inWhitespace)
                {
                    sb.Append(' ');
                    inWhitespace = true;
                }
            }
            else
            {
                sb.Append(ch);
                inWhitespace = false;
            }
        }

        return sb.ToString();
    }

    private static string Truncate(string value, int maxChars) =>
        value.Length <= maxChars
            ? value
            : string.Concat(value.AsSpan(0, maxChars - 3).TrimEnd(), "...");
}
