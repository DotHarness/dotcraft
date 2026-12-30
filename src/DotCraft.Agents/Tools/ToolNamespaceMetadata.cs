using Microsoft.Extensions.AI;

namespace DotCraft.Tools;

public interface IToolNamespaceMetadata
{
    string? ToolNamespace { get; }

    string? ToolNamespaceDescription => null;
}

/// <summary>
/// Carries the canonical composite identity independently from the flat alias used by
/// providers that cannot represent namespaces.
/// </summary>
public interface ICanonicalToolIdentityMetadata : IToolNamespaceMetadata
{
    ToolName CanonicalToolName { get; }

    string ProviderFlatName { get; }

    string IToolNamespaceMetadata.ToolNamespace => CanonicalToolName.Namespace!;
}

public interface IOpenAIResponsesFunctionToolMetadata
{
    bool? Strict { get; }

    bool ReservedSchema { get; }

    ToolFreeformInput? FreeformInput { get; }
}

public static class ToolNamespaceMetadataResolver
{
    public static bool TryGet(AITool tool, out string toolNamespace)
    {
        switch (tool)
        {
            case IToolNamespaceMetadata namespaced
                when TryNormalize(namespaced.ToolNamespace, out toolNamespace):
                return true;

            case IDeferredToolMetadata deferred
                when TryNormalize(deferred.DeferredToolNamespace, out toolNamespace):
                return true;

            default:
                toolNamespace = string.Empty;
                return false;
        }
    }

    public static string? GetDescription(AITool tool) =>
        tool is IToolNamespaceMetadata metadata ? metadata.ToolNamespaceDescription : null;

    private static bool TryNormalize(string? value, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(value))
            return false;

        normalized = value.Trim();
        return true;
    }
}

public static class ToolNamespaceDescriptionResolver
{
    public static string DefaultDescription(string namespaceName) =>
        $"Tools in the {namespaceName} namespace.";

    public static bool IsDefaultDescription(string namespaceName, string? description) =>
        string.IsNullOrWhiteSpace(description)
        || string.Equals(description.Trim(), DefaultDescription(namespaceName), StringComparison.Ordinal);

    public static string Resolve(
        string namespaceName,
        IEnumerable<string?> descriptions,
        out bool hasConflict)
    {
        var distinct = descriptions
            .Where(static description => !string.IsNullOrWhiteSpace(description))
            .Select(static description => description!.Trim())
            .Distinct(StringComparer.Ordinal)
            .Take(2)
            .ToArray();
        hasConflict = distinct.Length > 1;
        return distinct.Length == 1
            ? distinct[0]
            : DefaultDescription(namespaceName);
    }
}

public static class CanonicalToolIdentityMetadataResolver
{
    public static bool TryGet(AITool tool, out ToolName toolName, out string providerFlatName)
    {
        if (tool is ICanonicalToolIdentityMetadata metadata)
        {
            toolName = metadata.CanonicalToolName;
            providerFlatName = metadata.ProviderFlatName;
            return true;
        }

        toolName = default;
        providerFlatName = string.Empty;
        return false;
    }
}
