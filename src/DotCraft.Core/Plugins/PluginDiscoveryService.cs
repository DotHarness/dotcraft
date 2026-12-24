using System.Diagnostics;
using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.Logging;

namespace DotCraft.Plugins;

/// <summary>
/// Describes where a discovered plugin came from.
/// </summary>
public enum PluginDiscoverySourceKind
{
    Workspace,
    Explicit,
    UserGlobal,
    BuiltIn
}

/// <summary>
/// A discovered plugin manifest.
/// </summary>
public sealed record DiscoveredPlugin(
    PluginManifest Manifest,
    PluginDiscoverySourceKind SourceKind,
    string SourceRoot,
    bool Enabled,
    bool Installed = true,
    bool Installable = false,
    bool Removable = false,
    string? MarketplaceName = null)
{
    /// <summary>Catalog-time availability of each declared cross-plugin dependency.</summary>
    public IReadOnlyList<PluginDependencyObservation> DependencyObservations { get; init; } = [];

    public string Key { get; init; } = Manifest.Id;
}

/// <summary>
/// Result of a plugin discovery pass. <see cref="Plugins"/> holds one entry per plugin id, preferring the installed plugin.
/// </summary>
public sealed record PluginDiscoveryResult(
    IReadOnlyList<DiscoveredPlugin> Plugins,
    IReadOnlyList<PluginDiagnostic> Diagnostics)
{
    /// <summary>Catalog entries whose id <see cref="Plugins"/> already represents under another key.</summary>
    public IReadOnlyList<DiscoveredPlugin> AdditionalCatalogEntries { get; init; } = [];

    public IEnumerable<DiscoveredPlugin> CatalogEntries => Plugins.Concat(AdditionalCatalogEntries);
}

/// <summary>
/// Finds local DotCraft plugin manifests from workspace, configured, user-global, and bundled roots.
/// </summary>
public sealed class PluginDiscoveryService(
    string? userGlobalPluginsPath = null,
    IReadOnlyList<string>? builtInPluginSourceRoots = null,
    string? craftHome = null,
    ILogger? logger = null)
{
    private const int DiscoveryCacheCapacity = 8;
    private static readonly Lock DiscoveryCacheLock = new();
    private static readonly LinkedList<CachedDiscovery> DiscoveryCache = new();

    public static void ClearCache()
    {
        lock (DiscoveryCacheLock)
            DiscoveryCache.Clear();
    }

    public PluginDiscoveryService(
        DotCraft.Workspaces.DotCraftPaths paths,
        IReadOnlyList<string>? builtInPluginSourceRoots = null,
        ILogger? logger = null)
        : this(
            paths.UserData.ResolveOrNull("plugins"),
            builtInPluginSourceRoots,
            paths.UserData.RootPath,
            logger)
    {
    }

    /// <summary>
    /// Discovers enabled local plugin manifests for the current workspace.
    /// </summary>
    public PluginDiscoveryResult Discover(AppConfig config, string workspacePath, string botPath)
    {
        var result = DiscoverAll(config, workspacePath, botPath);
        return new PluginDiscoveryResult(
            result.Plugins.Where(plugin => plugin.Installed && plugin.Enabled).ToArray(),
            result.Diagnostics);
    }

    /// <summary>
    /// Discovers all local plugin manifests for the current workspace, including disabled plugins.
    /// </summary>
    public PluginDiscoveryResult DiscoverAll(AppConfig config, string workspacePath, string botPath)
    {
        var cacheKey = BuildDiscoveryCacheKey(config, workspacePath, botPath);
        if (TryGetCachedDiscovery(cacheKey, out var cached))
            return cached;

        var timer = Stopwatch.StartNew();
        var diagnostics = new List<PluginDiagnostic>();
        var candidates = EnumerateCandidates(config, workspacePath, botPath, diagnostics);
        var discovered = DiscoverCandidates(config, candidates, diagnostics);
        var byId = discovered.ToDictionary(static plugin => plugin.Manifest.Id, StringComparer.OrdinalIgnoreCase);
        var additional = new List<DiscoveredPlugin>();

        LogStage("plugin-local-manifests");
        var registryWatchedPaths = new List<string>();
        var builtInDiscovery = new BuiltInPluginCatalog(builtInPluginSourceRoots, config.Plugins, craftHome)
            .Discover(registryWatchedPaths);
        diagnostics.AddRange(builtInDiscovery.Diagnostics);
        foreach (var entry in builtInDiscovery.Plugins)
        {
            if (!byId.TryGetValue(entry.Manifest.Id, out var existing))
            {
                byId[entry.Manifest.Id] = entry;
                discovered.Add(entry);
            }
            else if (!existing.Installed)
            {
                additional.Add(entry);
            }
            else if (!PluginIds.KeysEqual(existing.Key, entry.Key))
            {
                additional.Add(entry with { Installable = false });
            }
        }

        LogStage("plugin-built-in-catalog");
        var projected = PluginDependencyCatalogProjection.Attach([.. discovered, .. additional]);
        var result = new PluginDiscoveryResult(
            projected.Take(discovered.Count).ToArray(),
            PluginDiagnostic.Deduplicate(diagnostics))
        {
            AdditionalCatalogEntries = projected.Skip(discovered.Count).ToArray()
        };
        LogStage("plugin-dependency-projection");
        if (!result.Diagnostics.Any(static diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error))
        {
            StoreCachedDiscovery(
                cacheKey,
                result,
                CollectWatchedPaths(config, workspacePath, botPath, result, registryWatchedPaths),
                CollectDesktopTreeStamps(result));
        }
        return result;

        void LogStage(string stage)
        {
            logger?.LogInformation("Startup stage {Stage} completed in {ElapsedMs}ms",
                stage, timer.Elapsed.TotalMilliseconds);
            timer.Restart();
        }
    }

    public PluginDiscoveryResult DiscoverDirectory(string directory, AppConfig config) =>
        DiscoverDirectories([directory], config);

    public PluginDiscoveryResult DiscoverDirectories(
        IReadOnlyList<string> directories, AppConfig config, IReadOnlySet<string>? allowedPluginIds = null)
    {
        if (allowedPluginIds is { Count: 0 })
            return new([], []);

        var diagnostics = new List<PluginDiagnostic>();
        var roots = directories.Select(directory => (directory, PluginDiscoverySourceKind.Explicit));
        var candidates = EnumerateRoots(roots, diagnostics);
        var discovered = DiscoverCandidates(config, candidates, diagnostics, allowedPluginIds);
        if (allowedPluginIds is not null)
        {
            var found = discovered.Select(plugin => plugin.Manifest.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
            foreach (var id in allowedPluginIds.Order(StringComparer.Ordinal))
                if (!found.Contains(id))
                    diagnostics.Add(PluginDiagnostic.Warning("PluginNotFound",
                        $"Allowed plugin '{id}' was not found in the selected plugin roots.", id));
        }

        return new PluginDiscoveryResult(PluginDependencyCatalogProjection.Attach(discovered),
            PluginDiagnostic.Deduplicate(diagnostics));
    }

    private static List<DiscoveredPlugin> DiscoverCandidates(
        AppConfig config, IEnumerable<PluginCandidate> candidates, List<PluginDiagnostic> diagnostics,
        IReadOnlySet<string>? allowedPluginIds = null)
    {
        var discovered = new List<DiscoveredPlugin>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var candidate in candidates)
        {
            var parse = PluginManifestParser.Load(candidate.PluginRoot);
            diagnostics.AddRange(parse.Diagnostics);
            var manifest = parse.Manifest;
            if (manifest == null || (allowedPluginIds is not null && !allowedPluginIds.Contains(manifest.Id)))
                continue;

            if (!seen.Add(manifest.Id))
            {
                diagnostics.Add(PluginDiagnostic.Warning(
                    "DuplicatePluginId",
                    $"Plugin '{manifest.Id}' was skipped because a higher-priority root already provided it.",
                    manifest.Id,
                    path: manifest.ManifestPath));
                continue;
            }

            var enabled = config.Plugins.IsPluginEnabled(manifest.Id);
            if (!enabled)
            {
                diagnostics.Add(PluginDiagnostic.Info(
                    "PluginDisabled",
                    $"Plugin '{manifest.Id}' is disabled by configuration.",
                    manifest.Id,
                    path: manifest.ManifestPath));
            }

            var removable = candidate.SourceKind is PluginDiscoverySourceKind.Workspace or PluginDiscoverySourceKind.UserGlobal
                            && IsStrictPathWithinDirectory(manifest.RootPath, candidate.SourceRoot);
            var marker = candidate.SourceKind == PluginDiscoverySourceKind.UserGlobal
                ? ManagedPluginMarker.TryRead(manifest.RootPath)
                : null;
            discovered.Add(new DiscoveredPlugin(
                manifest,
                candidate.SourceKind,
                candidate.SourceRoot,
                enabled,
                Installed: true,
                Installable: false,
                Removable: removable,
                MarketplaceName: marker?.MarketplaceName)
            {
                Key = marker == null ? manifest.Id : PluginIds.Key(manifest.Id, marker.MarketplaceName)
            });
        }

        return discovered;
    }

    private IReadOnlyList<PluginCandidate> EnumerateCandidates(
        AppConfig config,
        string workspacePath,
        string botPath,
        List<PluginDiagnostic> diagnostics)
    {
        var roots = new List<(string Path, PluginDiscoverySourceKind SourceKind)>
        {
            (Path.Combine(botPath, "plugins"), PluginDiscoverySourceKind.Workspace)
        };

        foreach (var explicitRoot in config.Plugins.PluginRoots)
        {
            if (string.IsNullOrWhiteSpace(explicitRoot))
                continue;

            var resolved = Path.IsPathRooted(explicitRoot)
                ? explicitRoot
                : Path.Combine(workspacePath, explicitRoot);
            roots.Add((resolved, PluginDiscoverySourceKind.Explicit));
        }

        if (!string.IsNullOrWhiteSpace(userGlobalPluginsPath))
            roots.Add((userGlobalPluginsPath, PluginDiscoverySourceKind.UserGlobal));

        return EnumerateRoots(roots, diagnostics);
    }

    private static IReadOnlyList<PluginCandidate> EnumerateRoots(
        IEnumerable<(string Path, PluginDiscoverySourceKind SourceKind)> roots, List<PluginDiagnostic> diagnostics)
    {
        var candidates = new List<PluginCandidate>();
        var pathComparer = OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        var candidateRoots = new HashSet<string>(pathComparer);
        foreach (var (root, sourceKind) in roots)
        {
            var fullRoot = Path.GetFullPath(root);
            var pluginRoots = ExpandRoot(fullRoot);
            if (pluginRoots == null)
            {
                diagnostics.Add(PluginDiagnostic.Info(
                    "PluginRootMissing",
                    $"Plugin root '{fullRoot}' does not exist.",
                    path: fullRoot));
                continue;
            }

            foreach (var pluginRoot in pluginRoots)
            {
                var fullPluginRoot = Path.GetFullPath(pluginRoot);
                if (!candidateRoots.Add(fullPluginRoot))
                    continue;

                candidates.Add(new PluginCandidate(fullPluginRoot, sourceKind, fullRoot));
            }
        }

        return candidates;
    }

    private static IEnumerable<string>? ExpandRoot(string root)
    {
        if (!Directory.Exists(root))
            return null;
        if (PluginManifestParser.IsValidPluginRoot(root))
            return [root];

        try
        {
            return Directory.GetDirectories(root)
                .OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase)
                .Where(PluginManifestParser.IsValidPluginRoot);
        }
        catch (DirectoryNotFoundException)
        {
            return null;
        }
    }

    private static bool IsStrictPathWithinDirectory(string path, string root)
    {
        var relative = Path.GetRelativePath(Path.GetFullPath(root), Path.GetFullPath(path));
        return !string.IsNullOrWhiteSpace(relative)
               && !relative.Equals(".", StringComparison.Ordinal)
               && !Path.IsPathRooted(relative)
               && !relative.Equals("..", StringComparison.Ordinal)
               && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
               && !relative.StartsWith(".." + Path.AltDirectorySeparatorChar, StringComparison.Ordinal);
    }

    private string BuildDiscoveryCacheKey(AppConfig config, string workspacePath, string botPath)
    {
        var builtInKey = builtInPluginSourceRoots is null
            ? $"env:{Environment.GetEnvironmentVariable(BuiltInPluginSourceResolver.EnvironmentVariableName) ?? ""}"
            : string.Join("|", builtInPluginSourceRoots);
        var defaultRegistryEnv = Environment.GetEnvironmentVariable(
            PluginSourceRegistryCatalog.DefaultRegistryUrlEnvironmentVariableName) ?? "";
        var additionalRegistriesEnv = Environment.GetEnvironmentVariable(
            PluginSourceRegistryCatalog.AdditionalRegistriesEnvironmentVariableName) ?? "";
        var configJson = JsonSerializer.Serialize(config.Plugins);
        return string.Join(
            "\u001f",
            Path.GetFullPath(workspacePath),
            Path.GetFullPath(botPath),
            userGlobalPluginsPath is null ? "" : Path.GetFullPath(userGlobalPluginsPath),
            craftHome is null ? "" : Path.GetFullPath(craftHome),
            builtInKey,
            defaultRegistryEnv,
            additionalRegistriesEnv,
            configJson);
    }

    private static bool TryGetCachedDiscovery(string key, out PluginDiscoveryResult result)
    {
        lock (DiscoveryCacheLock)
        {
            for (var node = DiscoveryCache.First; node is not null; node = node.Next)
            {
                if (!string.Equals(node.Value.Key, key, StringComparison.Ordinal))
                    continue;
                if (!ArePathStampsCurrent(node.Value.WatchedPaths)
                    || !AreDesktopTreeStampsCurrent(node.Value.DesktopTrees))
                {
                    DiscoveryCache.Remove(node);
                    break;
                }

                if (node != DiscoveryCache.First)
                {
                    DiscoveryCache.Remove(node);
                    DiscoveryCache.AddFirst(node);
                }
                result = node.Value.Result;
                return true;
            }
        }

        result = null!;
        return false;
    }

    private static void StoreCachedDiscovery(
        string key,
        PluginDiscoveryResult result,
        PathStamp[] watchedPaths,
        DesktopTreeStamp[] desktopTrees)
    {
        lock (DiscoveryCacheLock)
        {
            for (var node = DiscoveryCache.First; node is not null; node = node.Next)
            {
                if (!string.Equals(node.Value.Key, key, StringComparison.Ordinal))
                    continue;
                DiscoveryCache.Remove(node);
                break;
            }

            DiscoveryCache.AddFirst(new CachedDiscovery(key, result, watchedPaths, desktopTrees));
            while (DiscoveryCache.Count > DiscoveryCacheCapacity)
                DiscoveryCache.RemoveLast();
        }
    }

    private PathStamp[] CollectWatchedPaths(
        AppConfig config,
        string workspacePath,
        string botPath,
        PluginDiscoveryResult result,
        IReadOnlyList<string> registryWatchedPaths)
    {
        var comparer = OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        var paths = new HashSet<string>(comparer)
        {
            Path.GetFullPath(Path.Combine(botPath, "plugins"))
        };

        foreach (var explicitRoot in config.Plugins.PluginRoots)
        {
            if (string.IsNullOrWhiteSpace(explicitRoot))
                continue;
            paths.Add(Path.GetFullPath(Path.IsPathRooted(explicitRoot)
                ? explicitRoot
                : Path.Combine(workspacePath, explicitRoot)));
        }

        if (!string.IsNullOrWhiteSpace(userGlobalPluginsPath))
            paths.Add(Path.GetFullPath(userGlobalPluginsPath));

        if (!string.IsNullOrWhiteSpace(craftHome))
        {
            var home = Path.GetFullPath(craftHome);
            paths.Add(Path.Combine(home, "cache", "plugin-registries"));
            paths.Add(Path.Combine(home, "marketplaces"));
            paths.Add(Path.Combine(home, "plugin-config.json"));
        }

        var effectiveBuiltInRoots = builtInPluginSourceRoots ?? BuiltInPluginSourceResolver.ResolveEnvironmentRoots();
        foreach (var root in effectiveBuiltInRoots)
        {
            if (!string.IsNullOrWhiteSpace(root) && Path.IsPathRooted(root))
                paths.Add(Path.GetFullPath(root));
        }

        foreach (var path in registryWatchedPaths)
        {
            if (!string.IsNullOrWhiteSpace(path))
                paths.Add(Path.GetFullPath(path));
        }

        foreach (var plugin in result.CatalogEntries)
        {
            if (!string.IsNullOrWhiteSpace(plugin.SourceRoot))
                paths.Add(Path.GetFullPath(plugin.SourceRoot));
            if (!string.IsNullOrWhiteSpace(plugin.Manifest.RootPath))
            {
                var rootPath = Path.GetFullPath(plugin.Manifest.RootPath);
                paths.Add(rootPath);
                paths.Add(Path.Combine(rootPath, ".craft-plugin"));
                paths.Add(Path.Combine(rootPath, ".dotcraft-managed.json"));
            }
            if (!string.IsNullOrWhiteSpace(plugin.Manifest.ManifestPath))
                paths.Add(Path.GetFullPath(plugin.Manifest.ManifestPath));
            if (plugin.Manifest.Settings is { } settings)
                paths.Add(Path.GetFullPath(settings.Path));
            if (plugin.Manifest.Channel is { } channel)
            {
                paths.Add(Path.GetFullPath(channel.ManifestPath));
                paths.Add(Path.GetFullPath(channel.EntryPath));
            }
        }

        var stamps = new PathStamp[paths.Count];
        var index = 0;
        foreach (var path in paths)
            stamps[index++] = ReadPathStamp(path);
        return stamps;
    }

    private static bool ArePathStampsCurrent(PathStamp[] stamps)
    {
        for (var i = 0; i < stamps.Length; i++)
        {
            var current = ReadPathStamp(stamps[i].Path);
            if (current.Kind != stamps[i].Kind
                || current.Length != stamps[i].Length
                || current.LastWriteTicksUtc != stamps[i].LastWriteTicksUtc)
            {
                return false;
            }
        }
        return true;
    }

    private static DesktopTreeStamp[] CollectDesktopTreeStamps(PluginDiscoveryResult result)
    {
        List<DesktopTreeStamp>? stamps = null;
        foreach (var plugin in result.CatalogEntries)
        {
            if (plugin.Manifest.Desktop is null || string.IsNullOrWhiteSpace(plugin.Manifest.RootPath))
                continue;
            var outputRoot = Path.GetFullPath(Path.Combine(plugin.Manifest.RootPath, "desktop", "dist"));
            if (!TryReadDesktopTreeSignature(outputRoot, out var signature))
                continue;
            stamps ??= [];
            stamps.Add(new DesktopTreeStamp(outputRoot, signature));
        }

        return stamps is null ? [] : [.. stamps];
    }

    private static bool AreDesktopTreeStampsCurrent(DesktopTreeStamp[] stamps)
    {
        for (var i = 0; i < stamps.Length; i++)
        {
            if (!TryReadDesktopTreeSignature(stamps[i].OutputRoot, out var signature)
                || !string.Equals(signature, stamps[i].Signature, StringComparison.Ordinal))
            {
                return false;
            }
        }
        return true;
    }

    private static bool TryReadDesktopTreeSignature(string outputRoot, out string signature)
    {
        if (!Directory.Exists(outputRoot))
        {
            signature = string.Empty;
            return false;
        }
        try
        {
            signature = PluginContentTree.ReadMetadata(outputRoot).Signature;
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            signature = string.Empty;
            return false;
        }
    }

    private static PathStamp ReadPathStamp(string path)
    {
        var file = new FileInfo(path);
        if (file.Exists)
            return new PathStamp(path, 1, file.Length, file.LastWriteTimeUtc.Ticks);
        if (Directory.Exists(path))
            return new PathStamp(path, 2, 0, Directory.GetLastWriteTimeUtc(path).Ticks);
        return new PathStamp(path, 0, 0, 0);
    }

    private readonly record struct PathStamp(string Path, byte Kind, long Length, long LastWriteTicksUtc);

    private readonly record struct DesktopTreeStamp(string OutputRoot, string Signature);

    private sealed record CachedDiscovery(
        string Key,
        PluginDiscoveryResult Result,
        PathStamp[] WatchedPaths,
        DesktopTreeStamp[] DesktopTrees);

    private sealed record PluginCandidate(
        string PluginRoot,
        PluginDiscoverySourceKind SourceKind,
        string SourceRoot);
}
