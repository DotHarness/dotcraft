using System.Text.Json.Nodes;
using DotCraft.Configuration;

namespace DotCraft.Plugins;

internal sealed record BuiltInPluginSource(
    PluginManifest Manifest,
    string PluginRoot,
    string ContainerRoot,
    IReadOnlyList<PluginDiagnostic> Diagnostics,
    string? MarketplaceName = null,
    string? SourceIdentity = null,
    JsonObject? EntryManifest = null,
    PluginEntryRemote? Remote = null)
{
    public string Key => PluginIds.Key(Manifest.Id, MarketplaceName);
}

internal static class BuiltInPluginSourceResolver
{
    public const string EnvironmentVariableName = "DOTCRAFT_BUILTIN_PLUGIN_ROOTS";

    public static IReadOnlyList<BuiltInPluginSource> DiscoverHostBundled(
        IReadOnlyList<string>? sourceRoots,
        List<PluginDiagnostic>? diagnostics = null)
    {
        var roots = sourceRoots ?? ResolveEnvironmentRoots();
        var sources = new List<BuiltInPluginSource>();
        var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenPluginRoots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var root in roots)
        {
            if (string.IsNullOrWhiteSpace(root))
                continue;

            if (!Path.IsPathRooted(root))
            {
                diagnostics?.Add(PluginDiagnostic.Warning(
                    "BuiltInPluginRootNotAbsolute",
                    $"Built-in plugin root '{root}' is ignored because it is not absolute.",
                    path: root));
                continue;
            }

            var fullRoot = Path.GetFullPath(root);
            if (!Directory.Exists(fullRoot))
            {
                diagnostics?.Add(PluginDiagnostic.Warning(
                    "BuiltInPluginRootMissing",
                    $"Built-in plugin root '{fullRoot}' does not exist.",
                    path: fullRoot));
                continue;
            }

            foreach (var pluginRoot in ExpandRoot(fullRoot))
            {
                var fullPluginRoot = Path.GetFullPath(pluginRoot);
                if (!seenPluginRoots.Add(fullPluginRoot))
                    continue;

                var parse = PluginManifestParser.Load(fullPluginRoot);
                diagnostics?.AddRange(parse.Diagnostics);
                var manifest = parse.Manifest;
                if (manifest == null)
                    continue;

                var source = new BuiltInPluginSource(manifest, fullPluginRoot, fullRoot, parse.Diagnostics);
                if (seenKeys.Add(source.Key))
                    sources.Add(source);
            }
        }

        return sources;
    }

    public static IReadOnlyList<BuiltInPluginSource> Discover(
        IReadOnlyList<string>? sourceRoots,
        List<PluginDiagnostic> diagnostics,
        AppConfig.PluginsConfig? pluginsConfig = null,
        string? craftHome = null,
        ICollection<string>? watchedPaths = null)
    {
        var sources = DiscoverHostBundled(sourceRoots, diagnostics).ToList();
        var seenKeys = new HashSet<string>(sources.Select(static s => s.Key), StringComparer.OrdinalIgnoreCase);

        foreach (var registryPlugin in PluginSourceRegistryCatalog.Discover(pluginsConfig, diagnostics, craftHome, watchedPaths))
        {
            if (seenKeys.Add(registryPlugin.Key))
                sources.Add(registryPlugin);
        }

        return sources;
    }

    internal static IReadOnlyList<string> ResolveEnvironmentRoots()
    {
        var value = Environment.GetEnvironmentVariable(EnvironmentVariableName);
        if (string.IsNullOrWhiteSpace(value))
            return [];

        return value
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(root => !string.IsNullOrWhiteSpace(root))
            .ToArray();
    }

    private static IEnumerable<string> ExpandRoot(string root)
    {
        if (PluginManifestParser.IsValidPluginRoot(root))
        {
            yield return root;
            yield break;
        }

        foreach (var child in Directory.GetDirectories(root).OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase))
        {
            if (PluginManifestParser.IsValidPluginRoot(child))
                yield return child;
        }
    }
}
