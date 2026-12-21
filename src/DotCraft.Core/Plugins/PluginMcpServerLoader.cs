using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Workspaces;
using McpServerConfig = DotCraft.Mcp.McpServerConfig;
using McpServerOrigin = DotCraft.Mcp.McpServerOrigin;

namespace DotCraft.Plugins;

/// <summary>
/// Loads MCP server declarations contributed by enabled plugins.
/// </summary>
public static class PluginMcpServerLoader
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        Converters = { new McpServerConfigListConverter() }
    };

    public static IReadOnlyList<McpServerConfig> LoadEnabledPluginServers(
        AppConfig config,
        string workspacePath,
        string botPath,
        out IReadOnlyList<PluginDiagnostic> diagnostics)
    {
        var allDiagnostics = new List<PluginDiagnostic>();
        var discovery = new PluginDiscoveryService().Discover(config, workspacePath, botPath);
        allDiagnostics.AddRange(discovery.Diagnostics);

        var userDataPath = string.IsNullOrWhiteSpace(config.GlobalConfigPath)
            ? null : Path.GetDirectoryName(config.GlobalConfigPath);
        var paths = DotCraftPaths.Create(workspacePath, botPath, userDataPath);
        var configStore = new PluginConfigStore(paths);
        var servers = new List<McpServerConfig>();
        foreach (var plugin in discovery.Plugins)
        {
            var userConfig = ReadUserConfig(configStore, plugin.Manifest, allDiagnostics);
            servers.AddRange(LoadPluginServers(
                plugin,
                allDiagnostics,
                PluginDataPaths.Resolve(paths, plugin.Manifest.Id),
                userConfig));
        }

        diagnostics = allDiagnostics;
        return servers;
    }

    public static IReadOnlyList<McpServerConfig> LoadPluginServers(
        DiscoveredPlugin plugin,
        List<PluginDiagnostic> diagnostics,
        string? pluginDataPath = null,
        IReadOnlyDictionary<string, string>? userConfig = null)
    {
        var manifest = plugin.Manifest;
        var parsed = manifest.IsForeign
            ? PluginMcpDialect.Read(manifest, diagnostics)
            : ReadDeclarations(manifest, diagnostics);
        if (parsed is not { Count: > 0 })
            return [];

        var path = manifest.InlineMcpServers != null ? manifest.ManifestPath : manifest.McpServersPath;
        var pluginFingerprint = ManagedPluginMarker.TryRead(manifest.RootPath)?.Fingerprint;
        var installation = PluginInstallationPath.Normalize(manifest.RootPath);
        var result = new List<McpServerConfig>();
        foreach (var server in parsed)
        {
            var declaredName = server.Name.Trim();
            if (string.IsNullOrWhiteSpace(declaredName))
            {
                diagnostics.Add(PluginDiagnostic.Warning(
                    "InvalidPluginMcpServer",
                    "Plugin MCP server declaration is missing a name.",
                    manifest.Id,
                    path: path));
                continue;
            }

            var clone = server.Clone();
            clone.Name = $"{manifest.Id}:{declaredName}";
            clone.Origin = McpServerOrigin.Plugin(
                manifest.Id,
                manifest.Interface?.DisplayName ?? manifest.DisplayName,
                declaredName,
                pluginFingerprint);
            clone.Origin.PluginRoot = installation;

            if (userConfig is null)
            {
                ValidateDeclaredUserConfigKeys(clone, manifest, diagnostics, path);
                if (clone.NormalizedTransport == "stdio")
                    ExpandLaunchConfiguration(clone, manifest.RootPath, pluginDataPath, manifest.IsForeign, userConfig: null, missingUserConfigKeys: null);
            }
            else
            {
                var missingKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (clone.NormalizedTransport == "stdio")
                    ExpandLaunchConfiguration(clone, manifest.RootPath, pluginDataPath, manifest.IsForeign, userConfig, missingKeys);
                else if (clone.NormalizedTransport == "streamableHttp")
                    ExpandHttpUserConfig(clone, userConfig, missingKeys);

                if (missingKeys.Count > 0)
                {
                    ReportInvalidUserConfigKeys(missingKeys, manifest, diagnostics, path);
                    continue;
                }
            }

            if (!string.IsNullOrWhiteSpace(clone.Cwd))
                clone.Cwd = Path.GetFullPath(Path.Combine(manifest.RootPath, clone.Cwd));
            result.Add(clone);
        }

        return result;
    }

    internal static IReadOnlyDictionary<string, string> ReadUserConfig(
        PluginConfigStore configStore,
        PluginManifest manifest,
        List<PluginDiagnostic> diagnostics)
    {
        if (manifest.Settings is null)
            return new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            return PluginVariables.ReadUserConfigValues(configStore.Get(manifest).Value, manifest.Settings);
        }
        catch (PluginConfigException exception)
        {
            if (!diagnostics.Any(d => d.Severity == PluginDiagnosticSeverity.Error
                && d.PluginId == manifest.Id
                && d.Code == exception.Code
                && d.Message == exception.Message))
            {
                diagnostics.Add(PluginDiagnostic.Error(exception.Code, exception.Message, manifest.Id));
            }
            return new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        }
    }

    internal static bool HasUserConfigReferences(McpServerConfig server) =>
        CollectReferencedUserConfigKeys(server).Count > 0;

    internal static bool HasUnresolvedUserConfig(
        McpServerConfig server,
        IReadOnlyDictionary<string, string> userConfig)
    {
        foreach (var key in CollectReferencedUserConfigKeys(server))
        {
            if (!userConfig.TryGetValue(key, out var value) || string.IsNullOrWhiteSpace(value))
                return true;
        }

        return false;
    }

    private static List<McpServerConfig>? ReadDeclarations(PluginManifest manifest, List<PluginDiagnostic> diagnostics)
    {
        var path = manifest.McpServersPath;
        if (string.IsNullOrWhiteSpace(path))
            return null;

        JsonElement root;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path), new JsonDocumentOptions
            {
                AllowTrailingCommas = true,
                CommentHandling = JsonCommentHandling.Skip
            });
            root = doc.RootElement.Clone();
        }
        catch (Exception ex) when (ex is JsonException or IOException)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginMcpConfig",
                $"Failed to read plugin MCP config: {ex.Message}",
                manifest.Id,
                path: path));
            return null;
        }

        var serverRoot = TryGetObjectProperty(root, "mcpServers", out var nested)
            ? nested
            : root;

        try
        {
            return serverRoot.Deserialize<List<McpServerConfig>>(JsonOptions);
        }
        catch (JsonException ex)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginMcpConfig",
                $"Failed to parse plugin MCP config: {ex.Message}",
                manifest.Id,
                path: path));
            return null;
        }
    }

    private static void ExpandLaunchConfiguration(
        McpServerConfig server,
        string pluginRoot,
        string? pluginDataPath,
        bool claudeVariables,
        IReadOnlyDictionary<string, string>? userConfig,
        HashSet<string>? missingUserConfigKeys)
    {
        server.Command = PluginVariables.Expand(server.Command, pluginRoot, pluginDataPath, claudeVariables, userConfig, missingUserConfigKeys);
        if (Path.IsPathRooted(server.Command))
            server.Command = Path.GetFullPath(server.Command);
        server.Arguments = server.Arguments
            .Select(value => PluginVariables.Expand(value, pluginRoot, pluginDataPath, claudeVariables, userConfig, missingUserConfigKeys))
            .ToList();
        if (server.Cwd is not null)
            server.Cwd = PluginVariables.Expand(server.Cwd, pluginRoot, pluginDataPath, claudeVariables, userConfig, missingUserConfigKeys);
        foreach (var key in server.EnvironmentVariables.Keys.ToArray())
            server.EnvironmentVariables[key] = PluginVariables.Expand(
                server.EnvironmentVariables[key],
                pluginRoot,
                pluginDataPath,
                claudeVariables,
                userConfig,
                missingUserConfigKeys);

        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        var hostVariables = new List<(string Name, string? Value)> { ("PLUGIN_ROOT", pluginRoot), ("PLUGIN_DATA", pluginDataPath) };
        if (claudeVariables)
        {
            hostVariables.Add((PluginVariables.ClaudeRootVariable, pluginRoot));
            hostVariables.Add((PluginVariables.ClaudeDataVariable, pluginDataPath));
        }

        foreach (var (name, value) in hostVariables)
        {
            if (value is null)
                continue;
            foreach (var key in server.EnvironmentVariables.Keys.Where(key => key.Equals(name, comparison)).ToArray())
                server.EnvironmentVariables.Remove(key);
            server.EnvVars.RemoveAll(key => key.Equals(name, comparison));
            server.EnvironmentVariables[name] = value;
        }
    }

    private static void ExpandHttpUserConfig(
        McpServerConfig server,
        IReadOnlyDictionary<string, string> userConfig,
        HashSet<string> missingKeys)
    {
        if (!string.IsNullOrEmpty(server.Url))
            server.Url = PluginVariables.ExpandUserConfig(server.Url, userConfig, missingKeys);
        foreach (var key in server.Headers.Keys.ToArray())
            server.Headers[key] = PluginVariables.ExpandUserConfig(server.Headers[key], userConfig, missingKeys);
    }

    private static HashSet<string> CollectReferencedUserConfigKeys(McpServerConfig server)
    {
        var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (server.NormalizedTransport == "stdio")
        {
            PluginVariables.CollectUserConfigKeys(server.Command, keys);
            foreach (var argument in server.Arguments)
                PluginVariables.CollectUserConfigKeys(argument, keys);
            PluginVariables.CollectUserConfigKeys(server.Cwd, keys);
            foreach (var value in server.EnvironmentVariables.Values)
                PluginVariables.CollectUserConfigKeys(value, keys);
        }
        else if (server.NormalizedTransport == "streamableHttp")
        {
            PluginVariables.CollectUserConfigKeys(server.Url, keys);
            foreach (var value in server.Headers.Values)
                PluginVariables.CollectUserConfigKeys(value, keys);
        }

        return keys;
    }

    private static void ValidateDeclaredUserConfigKeys(
        McpServerConfig server,
        PluginManifest manifest,
        List<PluginDiagnostic> diagnostics,
        string? path)
    {
        var referenced = CollectReferencedUserConfigKeys(server);
        if (referenced.Count > 0)
            ReportInvalidUserConfigKeys(referenced, manifest, diagnostics, path);
    }

    private static void ReportInvalidUserConfigKeys(
        IEnumerable<string> keys,
        PluginManifest manifest,
        List<PluginDiagnostic> diagnostics,
        string? path)
    {
        var declared = manifest.Settings?.Fields
            .ToDictionary(field => field.Key, StringComparer.OrdinalIgnoreCase);

        foreach (var key in keys)
        {
            if (declared is not null && declared.TryGetValue(key, out var field))
            {
                if (PluginVariables.IsScalarSettingType(field.Type))
                    continue;

                diagnostics.Add(PluginDiagnostic.Warning(
                    "UnresolvedPluginMcpSetting",
                    $"Plugin MCP server setting '${{user_config.{key}}}' has unsupported type '{field.Type}'. Only scalar settings can be expanded.",
                    manifest.Id,
                    path: path));
                continue;
            }

            diagnostics.Add(PluginDiagnostic.Warning(
                "UnresolvedPluginMcpSetting",
                $"Plugin MCP server references undeclared setting '${{user_config.{key}}}'.",
                manifest.Id,
                path: path));
        }
    }

    private static bool TryGetObjectProperty(JsonElement element, string name, out JsonElement value)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in element.EnumerateObject())
            {
                if (property.NameEquals(name) || string.Equals(property.Name, name, StringComparison.OrdinalIgnoreCase))
                {
                    value = property.Value;
                    return true;
                }
            }
        }

        value = default;
        return false;
    }
}
