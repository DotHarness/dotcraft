using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DotCraft.SessionImport;

internal sealed record ExternalPluginSource(string Key, string Name, string? Marketplace = null, string? Ref = null,
    IReadOnlyList<string>? SparsePaths = null, string? ErrorCode = null)
{
    private static readonly string[] ManagedMarketplaces =
        ["openai-bundled", "openai-curated", "openai-curated-remote", "openai-primary-runtime"];

    public string Fingerprint => string.Join("\n", [Key, Marketplace ?? "", Ref ?? "", ErrorCode ?? "", .. SparsePaths ?? []]);

    public static IReadOnlyList<ExternalPluginSource> Discover(string source, string root)
    {
        var result = new List<ExternalPluginSource>();
        if (source == "cursor")
        {
            var markets = Path.Combine(root, "plugins", "marketplaces");
            if (!Directory.Exists(markets)) return result;
            foreach (var market in Directory.EnumerateDirectories(markets).Order(StringComparer.Ordinal))
            {
                var document = SetupImportScanner.ReadJson(Path.Combine(market, ".cursor-plugin", "marketplace.json"));
                if (document["plugins"] is not JsonArray entries) continue;
                var marketName = document["name"]?.GetValue<string>() ?? Path.GetFileName(market);
                foreach (var name in entries.OfType<JsonObject>().Select(entry => entry["name"]?.GetValue<string>()))
                    if (name != null && IsSegment(name) && Directory.Exists(Path.Combine(root, "plugins", "cache", Path.GetFileName(market), name)))
                        result.Add(new(name + "@" + marketName, name, Path.GetFullPath(market)));
            }
            return result;
        }

        var toml = source == "codex";
        var settings = toml ? SetupImportScanner.ReadToml(Path.Combine(root, "config.toml")) : SetupImportScanner.ClaudeSettings(root);
        if (settings[toml ? "plugins" : "enabledPlugins"] is not JsonObject enabled) return result;
        var marketplaces = toml ? settings["marketplaces"] as JsonObject
            : SetupImportScanner.ReadJson(Path.Combine(root, "plugins", "known_marketplaces.json"));
        foreach (var (key, value) in enabled)
        {
            try
            {
                if (toml ? value?["enabled"]?.GetValue<bool>() == false : value?.GetValue<bool>() != true) continue;
                result.Add(Resolve(toml, key, marketplaces));
            }
            catch (Exception ex) when (ex is IOException or InvalidOperationException or NotSupportedException or ArgumentException)
            {
                result.Add(new(key, key, ErrorCode: ex is NotSupportedException ? ex.Message : "import_plugin_source_invalid"));
            }
        }
        return result;
    }

    private static ExternalPluginSource Resolve(bool toml, string key, JsonObject? marketplaces)
    {
        var parts = key.Split('@');
        if (parts.Length != 2 || !IsSegment(parts[0]) || !IsSegment(parts[1]))
            throw new NotSupportedException("import_plugin_identity_unsupported");
        var (name, marketplace) = (parts[0], parts[1]);
        if (toml && ManagedMarketplaces.Contains(marketplace, StringComparer.Ordinal))
            throw new NotSupportedException("import_plugin_source_managed");
        if (marketplaces?[marketplace] is not JsonObject entry) throw new NotSupportedException("import_plugin_source_missing");
        if (toml)
        {
            return entry["source_type"]?.GetValue<string>() switch
            {
                "local" => Local(key, name, entry["source"]?.GetValue<string>()),
                "git" => new(key, name, Required(entry["source"]), entry["ref"]?.GetValue<string>(),
                    (entry["sparse_paths"] as JsonArray)?.Select(path => path!.GetValue<string>()).ToArray()),
                _ => throw new NotSupportedException("import_plugin_source_unsupported")
            };
        }
        if (entry["source"] is not JsonObject descriptor) throw new NotSupportedException("import_plugin_source_missing");
        return descriptor["source"]?.GetValue<string>() switch
        {
            "directory" or "local" => Local(key, name, descriptor["path"]?.GetValue<string>()),
            "github" => new(key, name, Required(descriptor["repo"]), descriptor["ref"]?.GetValue<string>()),
            "git" => new(key, name, Required(descriptor["url"]), descriptor["ref"]?.GetValue<string>()),
            _ => throw new NotSupportedException("import_plugin_source_unsupported")
        };
    }

    private static ExternalPluginSource Local(string key, string name, string? path) =>
        !string.IsNullOrWhiteSpace(path) && Directory.Exists(path)
            ? new(key, name, Path.GetFullPath(path))
            : throw new NotSupportedException("import_plugin_source_missing");

    private static string Required(JsonNode? node) =>
        node?.GetValue<string>() is { Length: > 0 } value ? value : throw new InvalidOperationException("Marketplace source is empty.");

    private static bool IsSegment(string text) => Regex.IsMatch(text, @"^[A-Za-z0-9][A-Za-z0-9._-]*$") && !text.Contains("..");
}
