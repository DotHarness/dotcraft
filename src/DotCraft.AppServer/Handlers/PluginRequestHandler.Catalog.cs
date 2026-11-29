using DotCraft.Configuration;
using DotCraft.Plugins;

namespace DotCraft.AppServer;

internal sealed partial class PluginRequestHandler
{
    private async Task DeployCatalogPluginAsync(string pluginKey, CancellationToken ct)
    {
        var dataPath = PluginDataPath("user");
        var pluginsConfig = appConfigMonitor?.Current.Plugins ?? new AppConfig.PluginsConfig();
        using var staging = await PluginEntryStaging
            .FetchForInstallAsync(builtInPluginSourceRoots, pluginsConfig, dataPath, pluginKey, ct)
            .ConfigureAwait(false);
        IReadOnlyList<PluginDiagnostic> deployDiagnostics =
        [
            .. staging.Diagnostics,
            .. new BuiltInPluginDeployer(
                    Path.Combine(dataPath, "plugins"),
                    builtInPluginSourceRoots,
                    pluginsConfig,
                    workspaceConfig.UserDataPath,
                    entryStaging: staging)
                .DeployPlugin(pluginKey)
        ];
        PluginDiagnosticsLogger.Write(deployDiagnostics, logger);
        var pluginId = PluginIds.IdFromKey(pluginKey);
        if (deployDiagnostics.Any(d => AppServerManagedPluginRefresher.IsBlockingDeployDiagnosticForPlugin(d, pluginId)))
            throw AppServerErrors.InvalidParams($"Plugin '{pluginKey}' could not be installed.");
    }

    private static DiscoveredPlugin? FindPluginEntry(PluginDiscoveryResult discovery, string id, string? marketplaceName)
    {
        if (string.IsNullOrWhiteSpace(marketplaceName))
            return discovery.Plugins.FirstOrDefault(candidate => PluginIds.EqualsCanonical(candidate.Manifest.Id, id));

        var key = PluginIds.Key(id, marketplaceName);
        return discovery.CatalogEntries.FirstOrDefault(candidate => PluginIds.KeysEqual(candidate.Key, key));
    }
}
