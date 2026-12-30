using System.ComponentModel;
using System.Text;
using DotCraft.GeneratedTools.Core;
using Microsoft.Extensions.AI;

namespace DotCraft.Tools;

/// <summary>
/// Provides the <c>SearchTools</c> AI function that allows the model to discover
/// deferred tools on demand. Matching tools are immediately activated so that
/// they appear in subsequent LLM calls and can be invoked directly.
/// </summary>
public sealed class ToolSearchTool(DeferredToolActivationIndex registry, int maxSearchResults = 5)
{
    internal static AIFunction CreateCanonicalFunction(
        DeferredToolActivationIndex registry,
        int maxSearchResults = 5,
        string? descriptionOverride = null)
    {
        var function = GeneratedToolFunctions.ToolSearchTool_SearchTools(
            new ToolSearchTool(registry, maxSearchResults));
        return string.IsNullOrWhiteSpace(descriptionOverride)
            ? function
            : new DescriptionOverrideFunction(function, descriptionOverride);
    }

    /// <summary>
    /// Search for deferred tools by keyword or exact <c>select:</c> name. Call this when you need a
    /// tool that is not in your current tool list. Returns the matching tool
    /// names and descriptions. After calling this, the matched tools become
    /// available for use in subsequent calls.
    /// </summary>
    [Tool]
    [ToolPresentation("core.deferred-search")]
    [Description(
        "Search for deferred tools by keyword or \"select:<tool_name>\" for direct selection. " +
        "Returns matching tool names and descriptions and makes them callable in subsequent turns.")]
    public string SearchTools(
        [Description("Keywords, namespace prefix, \"+term\" required terms, or \"select:<tool_name>\".")]
        string query,
        [Description("Maximum number of tools to return. Default: 5")]
        int maxResults = 5)
    {
        // Clamp model-supplied maxResults to the configured upper bound.
        var limit = Math.Min(maxResults, maxSearchResults);
        var results = registry.TrySelectAndActivate(query, limit, out var selected)
            ? selected
            : registry.SearchAndActivate(query, limit);

        if (results.Count == 0)
            return "No matching tools found. Try different keywords.";

        var sb = new StringBuilder();
        sb.AppendLine($"Found {results.Count} matching tool(s) — they are now available:");
        var announcedNamespaces = new HashSet<string>(StringComparer.Ordinal);
        foreach (var r in results)
        {
            if (registry.Entries.TryGetValue(r.Name, out var entry)
                && !string.IsNullOrWhiteSpace(entry.Namespace)
                && !ToolNamespaceDescriptionResolver.IsDefaultDescription(entry.Namespace, entry.NamespaceDescription)
                && announcedNamespaces.Add(entry.Namespace))
            {
                sb.Append("Namespace `").Append(entry.Namespace).Append("`: ")
                    .AppendLine(entry.NamespaceDescription!.Trim());
            }

            sb.Append("- **");
            sb.Append(r.Name);
            sb.Append("**");
            if (!string.IsNullOrWhiteSpace(r.Description))
            {
                sb.Append(": ");
                sb.Append(r.Description);
            }
            sb.AppendLine();
        }
        sb.AppendLine();
        sb.Append("You can call these tools directly in your next action.");

        return sb.ToString();
    }

    private sealed class DescriptionOverrideFunction(AIFunction inner, string description)
        : DelegatingAIFunction(inner)
    {
        public override string Description => description;
    }
}
