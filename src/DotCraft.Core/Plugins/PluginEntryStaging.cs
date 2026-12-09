using DotCraft.Configuration;
using DotCraft.Plugins.Marketplaces;

namespace DotCraft.Plugins;

public sealed class PluginEntryStaging : IDisposable
{
    private readonly string? _root;
    private readonly Dictionary<string, string> _pluginRoots;

    private PluginEntryStaging(string? root, Dictionary<string, string> pluginRoots, IReadOnlyList<PluginDiagnostic> diagnostics)
    {
        _root = root;
        _pluginRoots = pluginRoots;
        Diagnostics = diagnostics;
    }

    public IReadOnlyList<PluginDiagnostic> Diagnostics { get; }

    public bool IsEmpty => _pluginRoots.Count == 0 && Diagnostics.Count == 0;

    public static Task<PluginEntryStaging> FetchForInstallAsync(
        IReadOnlyList<string>? sourceRoots,
        AppConfig.PluginsConfig? pluginsConfig,
        string craftHome,
        string pluginKey,
        CancellationToken ct,
        IMarketplaceGitFetcher? fetcher = null) =>
        FetchAsync(sourceRoots, pluginsConfig, craftHome, fetcher, ct,
            source => PluginIds.KeysEqual(source.Key, pluginKey));

    public static Task<PluginEntryStaging> FetchInstalledAsync(
        string pluginsPath,
        IReadOnlyList<string>? sourceRoots,
        AppConfig.PluginsConfig? pluginsConfig,
        string craftHome,
        string? marketplaceName,
        CancellationToken ct,
        IMarketplaceGitFetcher? fetcher = null) =>
        FetchAsync(sourceRoots, pluginsConfig, craftHome, fetcher, ct, source =>
            (marketplaceName == null
             || string.Equals(source.MarketplaceName, marketplaceName, StringComparison.OrdinalIgnoreCase))
            && ManagedPluginMarker.TryRead(Path.Combine(pluginsPath, source.Manifest.Id)) is { } marker
            && BuiltInPluginDeployer.MatchesInstalledSource(marker, source, requireSourceIdentity: false));

    internal string? PluginRootFor(string pluginKey) => _pluginRoots.GetValueOrDefault(pluginKey);

    public void Dispose()
    {
        if (_root != null)
            DeleteDirectory(_root);
    }

    private static async Task<PluginEntryStaging> FetchAsync(
        IReadOnlyList<string>? sourceRoots,
        AppConfig.PluginsConfig? pluginsConfig,
        string craftHome,
        IMarketplaceGitFetcher? fetcher,
        CancellationToken ct,
        Func<BuiltInPluginSource, bool> select)
    {
        var diagnostics = new List<PluginDiagnostic>();
        var remote = BuiltInPluginSourceResolver.Discover(sourceRoots, [], pluginsConfig, craftHome)
            .Where(source => source.Remote != null && select(source))
            .ToList();
        var pluginRoots = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (remote.Count == 0)
            return new PluginEntryStaging(null, pluginRoots, diagnostics);

        fetcher ??= new MarketplaceGitFetcher();
        var root = MarketplaceStore.CreateStagingDirectory(craftHome);
        try
        {
            foreach (var source in remote)
            {
                var entry = source.Remote!;
                var checkout = Path.Combine(root, Guid.NewGuid().ToString("N"));
                try
                {
                    await fetcher.FetchAsync(entry.Repository, checkout, ct).ConfigureAwait(false);
                }
                catch (MarketplaceException ex)
                {
                    diagnostics.Add(PluginDiagnostic.Error(
                        "PluginRegistryEntryFetchFailed",
                        $"Plugin '{source.Manifest.Id}' could not be fetched: {ex.Message}",
                        source.Manifest.Id));
                    continue;
                }

                var pluginRoot = Path.GetFullPath(Path.Combine(checkout, entry.RelativePath));
                if (!Directory.Exists(pluginRoot))
                {
                    diagnostics.Add(PluginDiagnostic.Error(
                        "PluginRegistryPluginMissing",
                        $"Plugin marketplace entry '{source.Manifest.Id}' points to a missing plugin directory.",
                        source.Manifest.Id,
                        path: source.Manifest.ManifestPath));
                    continue;
                }

                pluginRoots[source.Key] = pluginRoot;
            }
        }
        catch
        {
            DeleteDirectory(root);
            throw;
        }

        return new PluginEntryStaging(root, pluginRoots, diagnostics);
    }

    private static void DeleteDirectory(string path)
    {
        try
        {
            if (!Directory.Exists(path))
                return;
            PluginDirectoryDeleter.ClearReadOnlyAttributes(path);
            Directory.Delete(path, recursive: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
        }
    }
}
