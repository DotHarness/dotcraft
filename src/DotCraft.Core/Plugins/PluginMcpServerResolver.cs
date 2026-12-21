using DotCraft.Configuration;
using Microsoft.Extensions.Logging;
using McpServerConfig = DotCraft.Mcp.McpServerConfig;
using McpServerOrigin = DotCraft.Mcp.McpServerOrigin;
using DotCraft.Workspaces;

namespace DotCraft.Plugins;

public sealed record PluginMcpServerSummary(
    string PluginId,
    string Name,
    string RuntimeName,
    string Transport,
    bool Enabled,
    bool Active,
    string? ShadowedBy);

public static class PluginMcpServerResolver
{
    public static IReadOnlyList<McpServerConfig> LoadEffectiveServers(
        AppConfig config,
        DotCraftPaths paths,
        out IReadOnlyList<PluginDiagnostic> diagnostics,
        ILogger? logger = null)
    {
        var allDiagnostics = new List<PluginDiagnostic>();
        var discovery = new PluginDiscoveryService(paths, logger: logger).Discover(config, paths.WorkspacePath, paths.Data.RootPath);
        allDiagnostics.AddRange(discovery.Diagnostics);
        var configStore = new PluginConfigStore(paths);
        var pluginServers = discovery.Plugins
            .SelectMany(plugin =>
            {
                var userConfig = PluginMcpServerLoader.ReadUserConfig(configStore, plugin.Manifest, allDiagnostics);
                return PluginMcpServerLoader.LoadPluginServers(
                    plugin,
                    allDiagnostics,
                    PluginDataPaths.Resolve(paths, plugin.Manifest.Id),
                    userConfig);
            })
            .ToList();
        diagnostics = allDiagnostics;
        return BuildEffectiveServers(DotCraft.Mcp.McpScopeStore.WithOrigins(config.McpServers,
            paths.Data.Resolve("config.json"), config.GlobalConfigPath), pluginServers);
    }

    public static IReadOnlyList<McpServerConfig> LoadEffectiveServers(
        AppConfig config,
        string workspacePath,
        string botPath,
        out IReadOnlyList<PluginDiagnostic> diagnostics)
    {
        var allDiagnostics = new List<PluginDiagnostic>();
        var userData = string.IsNullOrEmpty(config.GlobalConfigPath) ? null : Path.GetDirectoryName(config.GlobalConfigPath);
        var discovery = new PluginDiscoveryService(userData == null ? null : Path.Combine(userData, "plugins"), craftHome: userData).Discover(config, workspacePath, botPath);
        allDiagnostics.AddRange(discovery.Diagnostics);

        var paths = DotCraftPaths.Create(workspacePath, botPath, userData);
        var configStore = new PluginConfigStore(paths);
        var pluginServers = new List<McpServerConfig>();
        foreach (var plugin in discovery.Plugins)
        {
            var userConfig = PluginMcpServerLoader.ReadUserConfig(configStore, plugin.Manifest, allDiagnostics);
            pluginServers.AddRange(PluginMcpServerLoader.LoadPluginServers(
                plugin,
                allDiagnostics,
                PluginDataPaths.Resolve(paths, plugin.Manifest.Id),
                userConfig));
        }

        diagnostics = allDiagnostics;
        return BuildEffectiveServers(DotCraft.Mcp.McpScopeStore.WithOrigins(config.McpServers,
            Path.Combine(botPath, "config.json"), config.GlobalConfigPath), pluginServers);
    }

    public static IReadOnlyList<McpServerConfig> BuildEffectiveServers(
        IEnumerable<McpServerConfig> workspaceServers,
        IEnumerable<McpServerConfig> pluginServers)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<McpServerConfig>();

        foreach (var server in workspaceServers)
        {
            if (string.IsNullOrWhiteSpace(server.Name) || !names.Add(server.Name))
                continue;

            var clone = server.Clone();
            result.Add(clone);
        }

        foreach (var server in pluginServers)
        {
            if (string.IsNullOrWhiteSpace(server.Name) || !names.Add(server.Name))
                continue;

            result.Add(server.Clone());
        }

        return result;
    }

    public static IReadOnlyDictionary<string, IReadOnlyList<PluginMcpServerSummary>> BuildPluginMcpServerSummaries(
        IEnumerable<DiscoveredPlugin> plugins,
        IEnumerable<McpServerConfig> workspaceServers,
        List<PluginDiagnostic> diagnostics,
        PluginConfigStore? configStore = null)
    {
        var workspaceNames = workspaceServers
            .Where(server => !string.IsNullOrWhiteSpace(server.Name))
            .Select(server => server.Name)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var effectiveNames = new HashSet<string>(workspaceNames, StringComparer.OrdinalIgnoreCase);
        var summaries = new Dictionary<string, IReadOnlyList<PluginMcpServerSummary>>(StringComparer.OrdinalIgnoreCase);

        foreach (var plugin in plugins)
        {
            var pluginSummaries = new List<PluginMcpServerSummary>();
            var servers = PluginMcpServerLoader.LoadPluginServers(plugin, diagnostics);
            var userConfig = configStore is not null && servers.Any(PluginMcpServerLoader.HasUserConfigReferences)
                ? PluginMcpServerLoader.ReadUserConfig(configStore, plugin.Manifest, diagnostics)
                : null;
            foreach (var server in servers)
            {
                var declaredName = server.Origin.DeclaredName ?? server.Name;
                var configured = userConfig is null || !PluginMcpServerLoader.HasUnresolvedUserConfig(server, userConfig);
                string? shadowedBy = null;
                if (configured && effectiveNames.Contains(server.Name))
                    shadowedBy = workspaceNames.Contains(server.Name) ? "workspace" : "plugin";

                var active = plugin.Installed
                             && plugin.Enabled
                             && server.Enabled
                             && configured
                             && shadowedBy == null;

                if (active)
                    effectiveNames.Add(server.Name);

                pluginSummaries.Add(new PluginMcpServerSummary(
                    plugin.Manifest.Id,
                    declaredName,
                    server.Name,
                    server.NormalizedTransport,
                    server.Enabled,
                    active,
                    shadowedBy));
            }

            summaries[plugin.Manifest.Id] = pluginSummaries;
        }

        return summaries;
    }
}
