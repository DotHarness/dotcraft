using System.Text.Json.Nodes;
using DotCraft.Plugins.Marketplaces;

namespace DotCraft.Plugins;

internal sealed record PluginEntryRemote(MarketplaceSource Repository, string RelativePath);

internal static partial class PluginSourceRegistryCatalog
{
    private static readonly HashSet<string> InstallablePolicies = new(StringComparer.Ordinal)
    {
        "AVAILABLE",
        "INSTALLED_BY_DEFAULT"
    };

    public static BuiltInPluginSource? ResolveFetched(
        BuiltInPluginSource source,
        string pluginRoot,
        List<PluginDiagnostic> diagnostics)
    {
        var (manifest, entryManifest) = LoadEntryPlugin(pluginRoot, source.EntryManifest!, source.Manifest.ManifestPath, diagnostics);
        if (manifest == null || !ManifestMatchesEntry(manifest, source.Manifest.Id, diagnostics))
            return null;

        return source with { Manifest = manifest, PluginRoot = pluginRoot, EntryManifest = entryManifest, Remote = null };
    }

    private static BuiltInPluginSource? BuildPluginSource(
        string marketplaceName,
        string sourceIdentity,
        string registryRoot,
        string marketplacePath,
        MarketplaceDocumentEntry entry,
        List<PluginDiagnostic> diagnostics)
    {
        var name = NormalizeOptional(entry.Name);
        if (!PluginManifestParser.IsValidPluginId(name))
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntryName",
                "Plugin marketplace entry name is invalid.",
                name,
                path: marketplacePath));
            return null;
        }

        var pluginId = name!;
        var entrySource = entry.Source;
        if (entrySource == null)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntrySource",
                "Plugin marketplace entry source must be a path or an object naming its kind.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        if (entrySource.Kind is not (MarketplaceEntrySource.LocalKind or MarketplaceEntrySource.UrlKind or MarketplaceEntrySource.GitSubdirKind))
        {
            diagnostics.Add(PluginDiagnostic.Warning(
                "UnsupportedPluginRegistryEntrySource",
                $"Plugin marketplace entry '{pluginId}' was skipped because source kind '{entrySource.Kind}' is not supported.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        if (entry.Installation != null && !InstallablePolicies.Contains(entry.Installation))
        {
            diagnostics.Add(PluginDiagnostic.Warning(
                "PluginRegistryEntryNotAvailable",
                $"Plugin marketplace entry '{pluginId}' was skipped because it is not available for installation.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        var entryPath = NormalizeOptional(entrySource.Path);
        if (entryPath == null && entrySource.Kind != MarketplaceEntrySource.UrlKind)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntryPath",
                "Plugin marketplace entry source.path is required.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        var pathError = string.Empty;
        var prefixOptional = entrySource.Kind != MarketplaceEntrySource.LocalKind
            || marketplacePath.Replace('\\', '/').EndsWith("/.cursor-plugin/marketplace.json", StringComparison.Ordinal);
        var relativePath = entryPath == null ? string.Empty : ResolveRegistryRelativePath(entryPath, prefixOptional, out pathError);
        if (relativePath == null)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntryPath",
                $"Plugin marketplace entry source.path is invalid: {pathError}",
                pluginId,
                path: marketplacePath));
            return null;
        }

        return entrySource.Kind == MarketplaceEntrySource.LocalKind
            ? BuildLocalPluginSource(marketplaceName, sourceIdentity, registryRoot, marketplacePath, pluginId, relativePath, entry.Fields, diagnostics)
            : BuildRemotePluginSource(marketplaceName, sourceIdentity, registryRoot, marketplacePath, pluginId, relativePath, entrySource, entry.Fields, diagnostics);
    }

    private static BuiltInPluginSource? BuildLocalPluginSource(
        string marketplaceName,
        string sourceIdentity,
        string registryRoot,
        string marketplacePath,
        string pluginId,
        string relativePath,
        JsonObject fields,
        List<PluginDiagnostic> diagnostics)
    {
        var pluginRoot = Path.GetFullPath(Path.Combine(registryRoot, relativePath));
        if (!IsPathWithin(pluginRoot, registryRoot))
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntryPath",
                "Plugin marketplace entry source.path must stay within the marketplace root.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        if (!Directory.Exists(pluginRoot))
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "PluginRegistryPluginMissing",
                $"Plugin marketplace entry '{pluginId}' points to a missing plugin directory.",
                pluginId,
                path: pluginRoot));
            return null;
        }

        var (manifest, entryManifest) = LoadEntryPlugin(pluginRoot, fields, marketplacePath, diagnostics);
        if (manifest == null || !ManifestMatchesEntry(manifest, pluginId, diagnostics))
            return null;

        return new BuiltInPluginSource(manifest, pluginRoot, registryRoot, marketplaceName, sourceIdentity, entryManifest);
    }

    private static BuiltInPluginSource? BuildRemotePluginSource(
        string marketplaceName,
        string sourceIdentity,
        string registryRoot,
        string marketplacePath,
        string pluginId,
        string relativePath,
        MarketplaceEntrySource entrySource,
        JsonObject fields,
        List<PluginDiagnostic> diagnostics)
    {
        MarketplaceSource repository;
        try
        {
            var sparsePaths = relativePath.Length == 0 ? null : new[] { relativePath.Replace('\\', '/') };
            repository = MarketplaceSourceParser.Parse(
                entrySource.Url,
                NormalizeOptional(entrySource.Sha) ?? NormalizeOptional(entrySource.Ref),
                sparsePaths);
        }
        catch (MarketplaceException ex)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntrySource",
                $"Plugin marketplace entry source.url is invalid: {ex.Message}",
                pluginId,
                path: marketplacePath));
            return null;
        }

        if (repository.Kind != MarketplaceSourceKind.Git)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginRegistryEntrySource",
                "Plugin marketplace entry source.url must be a repository.",
                pluginId,
                path: marketplacePath));
            return null;
        }

        var parse = PluginManifestParser.ReadEntryMetadata(registryRoot, fields, marketplacePath);
        diagnostics.AddRange(parse.Diagnostics);
        if (parse.Manifest == null || !ManifestMatchesEntry(parse.Manifest, pluginId, diagnostics))
            return null;

        return new BuiltInPluginSource(parse.Manifest, registryRoot, registryRoot, marketplaceName, sourceIdentity, fields,
            new PluginEntryRemote(repository, relativePath));
    }

    private static (PluginManifest? Manifest, JsonObject? EntryManifest) LoadEntryPlugin(
        string pluginRoot,
        JsonObject fields,
        string marketplacePath,
        List<PluginDiagnostic> diagnostics)
    {
        if (PluginManifestLocation.Find(pluginRoot) != null)
        {
            var parse = PluginManifestParser.Load(pluginRoot);
            diagnostics.AddRange(parse.Diagnostics);
            return (parse.Manifest, null);
        }

        var entryParse = PluginManifestParser.LoadEntryManifest(pluginRoot, fields, marketplacePath);
        diagnostics.AddRange(entryParse.Diagnostics);
        return (entryParse.Manifest, fields);
    }

    private static bool ManifestMatchesEntry(PluginManifest manifest, string pluginId, List<PluginDiagnostic> diagnostics)
    {
        if (PluginIds.EqualsCanonical(manifest.Id, pluginId))
            return true;

        diagnostics.Add(PluginDiagnostic.Error(
            "PluginRegistryManifestIdMismatch",
            $"Plugin marketplace entry name '{pluginId}' does not match plugin manifest id '{manifest.Id}'.",
            pluginId,
            path: manifest.ManifestPath));
        return false;
    }

    private static string? ResolveRegistryRelativePath(string path, bool prefixOptional, out string error)
    {
        error = string.Empty;
        if (!path.StartsWith("./", StringComparison.Ordinal) && !prefixOptional)
        {
            error = "path must start with './'";
            return null;
        }

        var relative = path.StartsWith("./", StringComparison.Ordinal) ? path[2..] : path;
        if (string.IsNullOrWhiteSpace(relative) || relative == ".")
            return string.Empty;
        if (Path.IsPathRooted(relative))
        {
            error = "path must be relative";
            return null;
        }
        if (relative.Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries).Any(segment => segment == ".."))
        {
            error = "path must not contain '..'";
            return null;
        }

        return relative.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
    }

    private static bool IsPathWithin(string path, string root)
    {
        var relative = Path.GetRelativePath(Path.GetFullPath(root), Path.GetFullPath(path));
        return !Path.IsPathRooted(relative)
               && !relative.Equals("..", StringComparison.Ordinal)
               && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
               && !relative.StartsWith(".." + Path.AltDirectorySeparatorChar, StringComparison.Ordinal);
    }
}
