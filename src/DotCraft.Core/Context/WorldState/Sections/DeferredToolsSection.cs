using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Tools;

namespace DotCraft.Context.WorldState;

internal sealed class DeferredToolsSection : IWorldStateSection
{
    public const string SectionId = "deferred_tools";

    internal const int MaxNamespaceDescriptionChars = 250;
    internal const int MinBudgetChars = 4_000;
    internal const int MaxBudgetChars = 12_000;
    internal const int FallbackBudgetChars = 6_000;
    private const double ContextBudgetRatio = 0.01;
    private const int CharsPerToken = 4;

    private const string Heading = "## Deferred tools";
    private const string CodeModeKey = "codeMode";
    private const string SearchToolsKey = "searchTools";

    public string Id => SectionId;

    public JsonNode? Snapshot(WorldStateContext context)
    {
        if (context.DeferredTools is not { } entries)
            return null;

        var codeMode = new JsonObject();
        var searchTools = new JsonObject();
        foreach (var entry in entries)
        {
            var target = entry.Channel == DeferredToolDiscoveryChannel.CodeMode ? codeMode : searchTools;
            var tools = new JsonArray();
            foreach (var name in entry.ToolNames)
                tools.Add(name);

            var item = new JsonObject { ["tools"] = tools };
            var normalized = NormalizeDescription(entry.Description);
            if (!string.IsNullOrEmpty(normalized))
                item["description"] = normalized;
            target[entry.Namespace] = item;
        }

        return new JsonObject
        {
            [CodeModeKey] = codeMode,
            [SearchToolsKey] = searchTools
        };
    }

    public string? RenderDiff(WorldStateContext context, PreviousSectionState previous)
    {
        if (context.DeferredTools is not { } entries)
            return null;

        var previouslyShown = previous.Kind switch
        {
            PreviousSectionKind.Known => HasEntries(previous.Value),
            PreviousSectionKind.Unknown => true,
            _ => false
        };

        if (entries.Count == 0)
            return previouslyShown ? $"{Heading}\nNo deferred tools remain." : null;

        var budgetChars = ResolveBudgetChars(context.ContextWindowTokens);
        if (previous.TryGetKnown(out var priorNode) && HasEntries(priorNode))
            return RenderDelta(entries, priorNode, budgetChars);

        return RenderFull(entries, budgetChars, previouslyShown);
    }

    internal static int ResolveBudgetChars(int? contextWindowTokens) =>
        contextWindowTokens is > 0
            ? Math.Clamp((int)(contextWindowTokens.Value * ContextBudgetRatio * CharsPerToken), MinBudgetChars, MaxBudgetChars)
            : FallbackBudgetChars;

    private static string RenderFull(
        IReadOnlyList<DeferredToolNamespaceCatalogEntry> entries,
        int budgetChars,
        bool replacesPrevious)
    {
        var codeMode = entries.Where(static e => e.Channel == DeferredToolDiscoveryChannel.CodeMode).ToArray();
        var searchTools = entries.Where(static e => e.Channel == DeferredToolDiscoveryChannel.SearchTools).ToArray();

        var sb = new StringBuilder(Heading);
        if (replacesPrevious)
            sb.Append("\nThis list replaces any deferred tools list shown earlier.");

        var remaining = Math.Max(256, budgetChars - sb.Length);
        var groups = BuildGroups(codeMode, searchTools);
        AppendBoundedGroups(sb, groups, remaining);
        return sb.ToString().TrimEnd();
    }

    private static string? RenderDelta(
        IReadOnlyList<DeferredToolNamespaceCatalogEntry> currentEntries,
        JsonNode priorNode,
        int budgetChars)
    {
        var priorCodeMode = ReadChannelSnapshot(priorNode, CodeModeKey);
        var priorSearchTools = ReadChannelSnapshot(priorNode, SearchToolsKey);

        var currentCodeMode = currentEntries
            .Where(static e => e.Channel == DeferredToolDiscoveryChannel.CodeMode)
            .ToDictionary(static e => e.Namespace, StringComparer.Ordinal);
        var currentSearchTools = currentEntries
            .Where(static e => e.Channel == DeferredToolDiscoveryChannel.SearchTools)
            .ToDictionary(static e => e.Namespace, StringComparer.Ordinal);

        var addedOrUpdatedCodeMode = FindAddedOrUpdated(currentCodeMode, priorCodeMode);
        var addedOrUpdatedSearchTools = FindAddedOrUpdated(currentSearchTools, priorSearchTools);
        var removedCodeMode = FindRemoved(currentCodeMode, priorCodeMode);
        var removedSearchTools = FindRemoved(currentSearchTools, priorSearchTools);

        var sb = new StringBuilder(Heading);
        var remaining = Math.Max(256, budgetChars - sb.Length);

        var groups = new List<(string? Heading, string? Hint, DeferredToolNamespaceCatalogEntry[] Entries)>();
        if (addedOrUpdatedCodeMode.Length > 0)
            groups.Add(("### Added or updated in CodeMode", null, addedOrUpdatedCodeMode));
        if (addedOrUpdatedSearchTools.Length > 0)
            groups.Add(("### Added or updated via SearchTools", null, addedOrUpdatedSearchTools));

        if (groups.Count > 0)
        {
            var removalReserve = EstimateRemovalChars(removedCodeMode, removedSearchTools);
            AppendBoundedGroups(sb, groups, Math.Max(256, remaining - removalReserve));
        }

        AppendRemoved(sb, "### Removed from CodeMode", removedCodeMode);
        AppendRemoved(sb, "### Removed from SearchTools", removedSearchTools);
        return sb.Length > Heading.Length ? sb.ToString().TrimEnd() : null;
    }

    private static List<(string? Heading, string? Hint, DeferredToolNamespaceCatalogEntry[] Entries)> BuildGroups(
        DeferredToolNamespaceCatalogEntry[] codeMode,
        DeferredToolNamespaceCatalogEntry[] searchTools)
    {
        var groups = new List<(string? Heading, string? Hint, DeferredToolNamespaceCatalogEntry[] Entries)>(2);
        var showHeadings = codeMode.Length > 0 && searchTools.Length > 0;
        if (codeMode.Length > 0)
        {
            groups.Add((
                showHeadings ? "### Available in CodeMode" : null,
                "Inspect declarations with `ALL_TOOLS` or `tools.SearchTools` inside `CodeMode`, then call `tools.<name>(args)`.",
                codeMode));
        }
        if (searchTools.Length > 0)
        {
            groups.Add((
                showHeadings ? "### Available via SearchTools" : null,
                "Load schemas with `SearchTools` (`select:<name>` or keywords) before calling.",
                searchTools));
        }
        return groups;
    }

    private static void AppendBoundedGroups(
        StringBuilder sb,
        IReadOnlyList<(string? Heading, string? Hint, DeferredToolNamespaceCatalogEntry[] Entries)> groups,
        int budgetChars)
    {
        var allEntries = groups.SelectMany(static group => group.Entries).ToArray();
        var overheadChars = groups.Sum(static group =>
            2
            + (group.Heading is null ? 0 : group.Heading.Length + 1)
            + (group.Hint is null ? 0 : group.Hint.Length + 1));
        var entryBudget = Math.Max(128, budgetChars - overheadChars);

        var fullSize = allEntries.Sum(static e => FormatLine(e, includeDescription: true, includeToolNames: true).Length + 1);
        var namesOnlySize = allEntries.Sum(static e => FormatLine(e, includeDescription: false, includeToolNames: true).Length + 1);
        var summaryWithDescSize = allEntries.Sum(static e => FormatLine(e, includeDescription: true, includeToolNames: false).Length + 1);

        bool includeDescription;
        bool includeToolNames;
        if (fullSize <= entryBudget)
        {
            includeDescription = true;
            includeToolNames = true;
        }
        else if (namesOnlySize <= entryBudget)
        {
            includeDescription = false;
            includeToolNames = true;
        }
        else if (summaryWithDescSize <= entryBudget)
        {
            includeDescription = true;
            includeToolNames = false;
        }
        else
        {
            includeDescription = false;
            includeToolNames = false;
        }

        if (!includeToolNames)
            sb.Append("\nTool names are omitted to save space. Search a namespace by prefix or `+term` keywords.");

        var written = 0;
        foreach (var (heading, hint, entries) in groups)
        {
            sb.Append("\n\n");
            if (heading is not null)
                sb.Append(heading).Append('\n');
            if (hint is not null)
                sb.Append(hint).Append('\n');

            var omitted = 0;
            for (var i = 0; i < entries.Length; i++)
            {
                var line = FormatLine(entries[i], includeDescription, includeToolNames);
                if (written > 0 && written + line.Length + 1 > entryBudget)
                {
                    omitted = entries.Length - i;
                    break;
                }

                if (i > 0)
                    sb.Append('\n');
                sb.Append(line);
                written += line.Length + 1;
            }

            if (omitted > 0)
                sb.Append("\n- (").Append(omitted).Append(" more omitted)");
        }
    }

    private static string FormatLine(
        DeferredToolNamespaceCatalogEntry entry,
        bool includeDescription,
        bool includeToolNames)
    {
        var label = string.IsNullOrEmpty(entry.Namespace) ? "(root)" : entry.Namespace;
        var description = includeDescription ? NormalizeDescription(entry.Description) : null;
        var sb = new StringBuilder("- ").Append(label);

        if (!includeToolNames)
        {
            sb.Append(" (").Append(entry.ToolNames.Count)
                .Append(entry.ToolNames.Count == 1 ? " tool)" : " tools)");
            if (!string.IsNullOrEmpty(description))
                sb.Append(": ").Append(description);
            return sb.ToString();
        }

        if (!string.IsNullOrEmpty(description))
            sb.Append(" — ").Append(description);

        sb.Append(": ").Append(string.Join(", ", entry.ToolNames));
        return sb.ToString();
    }

    private static void AppendRemoved(StringBuilder sb, string heading, string[] removedNamespaces)
    {
        if (removedNamespaces.Length == 0)
            return;

        sb.Append("\n\n").Append(heading).Append('\n');
        for (var i = 0; i < removedNamespaces.Length; i++)
        {
            if (i > 0)
                sb.Append('\n');
            var label = string.IsNullOrEmpty(removedNamespaces[i]) ? "(root)" : removedNamespaces[i];
            sb.Append("- ").Append(label);
        }
    }

    private static int EstimateRemovalChars(string[] removedCodeMode, string[] removedSearchTools)
    {
        var total = 0;
        if (removedCodeMode.Length > 0)
            total += 40 + removedCodeMode.Sum(static name => name.Length + 3);
        if (removedSearchTools.Length > 0)
            total += 45 + removedSearchTools.Sum(static name => name.Length + 3);
        return total;
    }

    private static DeferredToolNamespaceCatalogEntry[] FindAddedOrUpdated(
        Dictionary<string, DeferredToolNamespaceCatalogEntry> current,
        Dictionary<string, (string Description, string[] Tools)> prior)
    {
        var changed = new List<DeferredToolNamespaceCatalogEntry>();
        foreach (var (ns, entry) in current.OrderBy(static pair => pair.Key, StringComparer.Ordinal))
        {
            var currentDesc = NormalizeDescription(entry.Description) ?? string.Empty;
            if (!prior.TryGetValue(ns, out var old)
                || !string.Equals(old.Description, currentDesc, StringComparison.Ordinal)
                || !old.Tools.SequenceEqual(entry.ToolNames, StringComparer.Ordinal))
            {
                changed.Add(entry);
            }
        }

        return changed.ToArray();
    }

    private static string[] FindRemoved(
        Dictionary<string, DeferredToolNamespaceCatalogEntry> current,
        Dictionary<string, (string Description, string[] Tools)> prior) =>
        prior.Keys
            .Where(ns => !current.ContainsKey(ns))
            .OrderBy(static ns => ns, StringComparer.Ordinal)
            .ToArray();

    private static bool HasEntries(JsonNode? node) =>
        node is JsonObject obj
        && ((obj[CodeModeKey] is JsonObject { Count: > 0 })
            || (obj[SearchToolsKey] is JsonObject { Count: > 0 }));

    private static Dictionary<string, (string Description, string[] Tools)> ReadChannelSnapshot(
        JsonNode priorNode,
        string key)
    {
        var result = new Dictionary<string, (string Description, string[] Tools)>(StringComparer.Ordinal);
        if (priorNode is not JsonObject root || root[key] is not JsonObject channel)
            return result;

        foreach (var pair in channel)
        {
            if (pair.Value is not JsonObject entry)
                continue;

            var description = entry["description"] is JsonValue descValue && descValue.TryGetValue<string>(out var text)
                ? text
                : string.Empty;
            var tools = entry["tools"] is JsonArray array
                ? array.Select(static item => item?.GetValue<string>() ?? string.Empty)
                    .Where(static name => !string.IsNullOrEmpty(name))
                    .ToArray()
                : [];
            result[pair.Key] = (description, tools);
        }

        return result;
    }

    private static string? NormalizeDescription(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        var firstLine = value
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .FirstOrDefault();
        if (string.IsNullOrWhiteSpace(firstLine))
            return null;

        var sb = new StringBuilder(firstLine.Length);
        var inWhitespace = false;
        foreach (var ch in firstLine)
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

        var normalized = sb.ToString();
        return normalized.Length <= MaxNamespaceDescriptionChars
            ? normalized
            : string.Concat(normalized.AsSpan(0, MaxNamespaceDescriptionChars - 3).TrimEnd(), "...");
    }
}
