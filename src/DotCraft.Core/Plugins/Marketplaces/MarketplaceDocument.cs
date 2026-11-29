using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace DotCraft.Plugins.Marketplaces;

/// <summary>
/// The marketplace index document that lists a marketplace's installable plugins.
/// </summary>
internal sealed class MarketplaceDocument
{
    public string? Name { get; set; }

    [JsonPropertyName("interface")]
    public MarketplaceDocumentInterface? Interface { get; set; }

    public List<JsonNode?> Plugins { get; set; } = [];
}

internal sealed class MarketplaceDocumentInterface
{
    public string? DisplayName { get; set; }
}

internal sealed record MarketplaceDocumentLocation(string Root, string MarketplacePath)
{
    public string DocumentPath =>
        Path.GetFullPath(Path.Combine(Root, MarketplaceDocumentLoader.NormalizeRelativePath(MarketplacePath)));
}

/// <summary>
/// Locates, reads, and validates marketplace documents inside a marketplace root.
/// </summary>
internal static class MarketplaceDocumentLoader
{
    public const string DefaultMarketplacePath = ".craft/plugins/marketplace.json";

    public static readonly IReadOnlyList<string> DocumentPaths =
    [
        DefaultMarketplacePath,
        ".agents/plugins/marketplace.json",
        ".claude-plugin/marketplace.json",
        ".cursor-plugin/marketplace.json"
    ];

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        AllowDuplicateProperties = false
    };

    /// <summary>
    /// An archive that unpacks into a single top-level directory is transparently descended into once.
    /// </summary>
    public static MarketplaceDocumentLocation? Locate(string snapshotRoot, string? marketplacePath)
    {
        if (marketplacePath != null && !IsSafeRelativePath(marketplacePath))
            return null;

        var candidates = marketplacePath == null ? DocumentPaths : [marketplacePath];
        var found = FindIn(snapshotRoot, candidates);
        if (found != null)
            return found;

        string[] children;
        try
        {
            children = Directory.GetDirectories(snapshotRoot);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }

        return children.Length == 1 ? FindIn(children[0], candidates) : null;
    }

    /// <summary>
    /// Reads the marketplace document at <paramref name="documentPath"/>, or returns null with a reason.
    /// </summary>
    public static MarketplaceDocument? TryLoad(string documentPath, out string error)
    {
        error = string.Empty;
        try
        {
            var document = JsonSerializer.Deserialize<MarketplaceDocument>(File.ReadAllText(documentPath), JsonOptions);
            if (document == null)
                error = "Marketplace document is empty.";
            return document;
        }
        catch (Exception ex) when (ex is JsonException or ArgumentException)
        {
            error = $"Failed to parse marketplace document: {ex.Message}";
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            error = $"Failed to read marketplace document: {ex.Message}";
            return null;
        }
    }

    /// <summary>
    /// Validates that <paramref name="root"/> holds a usable marketplace and returns its name, display
    /// name, and document path. Throws <see cref="MarketplaceException"/> with a stable code when it does not.
    /// </summary>
    public static (string Name, string? DisplayName, string MarketplacePath) ValidateRoot(string root, string? marketplacePath)
    {
        var location = Locate(root, marketplacePath)
            ?? throw new MarketplaceException(
                MarketplaceErrorCodes.DocumentMissing,
                marketplacePath == null
                    ? "The source is not a plugin marketplace: it has no marketplace document."
                    : $"Marketplace source does not contain '{marketplacePath}'.");

        var document = TryLoad(location.DocumentPath, out var error)
            ?? throw new MarketplaceException(MarketplaceErrorCodes.DocumentMissing, error);

        var name = document.Name?.Trim();
        if (string.IsNullOrEmpty(name))
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.DocumentMissing,
                "Marketplace document must declare a name.");
        }

        if (!IsSafeSegment(name))
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.DocumentMissing,
                $"Marketplace name '{name}' is not a usable directory name.");
        }

        var displayName = string.IsNullOrWhiteSpace(document.Interface?.DisplayName) ? null : document.Interface!.DisplayName!.Trim();
        return (name, displayName, location.MarketplacePath);
    }

    /// <summary>Converts a marketplace-relative document path to a platform path segment.</summary>
    public static string NormalizeRelativePath(string path)
    {
        var normalized = path.Replace('\\', '/').Trim();
        if (normalized.StartsWith("./", StringComparison.Ordinal))
            normalized = normalized[2..];
        return normalized.Replace('/', Path.DirectorySeparatorChar);
    }

    /// <summary>True when the document path stays inside the marketplace root.</summary>
    public static bool IsSafeRelativePath(string path)
    {
        var normalized = path.Replace('\\', '/').Trim();
        if (normalized.StartsWith("./", StringComparison.Ordinal))
            normalized = normalized[2..];
        if (string.IsNullOrWhiteSpace(normalized) || Path.IsPathRooted(normalized))
            return false;
        return normalized
            .Split('/', StringSplitOptions.RemoveEmptyEntries)
            .All(segment => segment != "..");
    }

    private static MarketplaceDocumentLocation? FindIn(string root, IReadOnlyList<string> candidates)
    {
        foreach (var candidate in candidates)
        {
            if (File.Exists(Path.Combine(root, NormalizeRelativePath(candidate))))
                return new MarketplaceDocumentLocation(Path.GetFullPath(root), candidate);
        }

        return null;
    }

    private static bool IsSafeSegment(string name) =>
        name is not ("." or "..")
        && name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0
        && !name.Contains('/', StringComparison.Ordinal)
        && !name.Contains('\\', StringComparison.Ordinal);
}
