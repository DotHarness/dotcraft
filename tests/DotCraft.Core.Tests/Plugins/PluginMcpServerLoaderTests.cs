using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using DotCraft.Plugins;
using DotCraft.Workspaces;
using Xunit;

namespace DotCraft.Tests.Plugins;

public sealed class PluginMcpServerLoaderTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-mcp-plugin-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void ExpandsLaunchFieldsBeforeResolvingWorkingDirectory()
    {
        var plugin = WritePlugin(new
        {
            command = "${PLUGIN_ROOT}/bin/server",
            arguments = new[] { "${PLUGIN_ROOT}/server.js", "${PLUGIN_DATA}/../opaque", "${PLUGIN_ROOT}|${PLUGIN_DATA}|${PLUGIN_ROOT}" },
            environmentVariables = new Dictionary<string, string>
            {
                ["HOME_PATH"] = "${PLUGIN_ROOT}",
                ["CACHE_PATH"] = "${PLUGIN_DATA}/cache",
                ["${PLUGIN_ROOT}"] = "key stays literal"
            },
            cwd = "${PLUGIN_DATA}/cache/.."
        });
        var data = Path.Combine(_root, "user data", "plugin-data", "demo");
        var diagnostics = new List<PluginDiagnostic>();

        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, diagnostics, data));

        Assert.Empty(diagnostics);
        Assert.Equal(Path.GetFullPath(Path.Combine(plugin.Manifest.RootPath, "bin/server")), server.Command);
        Assert.Equal(new[] { plugin.Manifest.RootPath + "/server.js", data + "/../opaque",
            plugin.Manifest.RootPath + "|" + data + "|" + plugin.Manifest.RootPath }, server.Arguments);
        Assert.Equal(data, server.Cwd);
        Assert.Equal(plugin.Manifest.RootPath, server.EnvironmentVariables["HOME_PATH"]);
        Assert.Equal(data + "/cache", server.EnvironmentVariables["CACHE_PATH"]);
        Assert.Equal("key stays literal", server.EnvironmentVariables["${PLUGIN_ROOT}"]);
        Assert.Equal(plugin.Manifest.RootPath, server.EnvironmentVariables["PLUGIN_ROOT"]);
        Assert.Equal(data, server.EnvironmentVariables["PLUGIN_DATA"]);
    }

    [Fact]
    public void ExpansionDoesNotRescanInsertedPathsOrExpandUnknownVariables()
    {
        var plugin = WritePlugin(new
        {
            command = "node",
            arguments = new[] { "${PLUGIN_ROOT}|${PLUGIN_DATA}", "${UNSET_VALUE}", "${plugin_root}" },
            environmentVariables = new { VALUE = "${PLUGIN_ROOT}|${PLUGIN_DATA}" }
        }, "plugin ${PLUGIN_DATA}");

        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data")));

        Assert.Equal(plugin.Manifest.RootPath + "|" + Path.Combine(_root, "data"), server.Arguments[0]);
        Assert.Equal(server.Arguments[0], server.EnvironmentVariables["VALUE"]);
        Assert.Equal(new[] { "${UNSET_VALUE}", "${plugin_root}" }, server.Arguments.Skip(1));
        Assert.Null(server.Cwd);
    }

    [Fact]
    public void HostPluginEnvironmentCannotBeOverriddenOrForwarded()
    {
        var key = OperatingSystem.IsWindows() ? "plugin_root" : "PLUGIN_ROOT";
        var plugin = WritePlugin(new
        {
            command = "node",
            environmentVariables = new Dictionary<string, string> { [key] = "wrong root", ["PLUGIN_DATA"] = "wrong data" },
            envVars = new[] { key, "PLUGIN_ROOT", "PLUGIN_DATA", "PATH" }
        });
        var data = Path.Combine(_root, "data");

        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], data));

        Assert.Equal(plugin.Manifest.RootPath, server.EnvironmentVariables["PLUGIN_ROOT"]);
        Assert.Equal(data, server.EnvironmentVariables["PLUGIN_DATA"]);
        Assert.Equal(new[] { "PATH" }, server.EnvVars);
        Assert.Equal(2, server.EnvironmentVariables.Count);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void EffectiveRuntimeUsesSharedPluginDataRoot(bool configureUserData)
    {
        var workspace = Path.Combine(_root, "workspace");
        var bot = Path.Combine(workspace, ".craft");
        var user = configureUserData ? Path.Combine(_root, "user") : null;
        var paths = DotCraftPaths.Create(workspace, bot, user);
        WritePlugin(new { command = "node", arguments = new[] { "${PLUGIN_DATA}/cache" } },
            Path.Combine("workspace", ".craft", "plugins", "demo"));

        var servers = PluginMcpServerResolver.LoadEffectiveServers(new AppConfig(), paths, out var diagnostics);

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var server = Assert.Single(servers);
        var data = PluginDataPaths.Resolve(paths, "demo");
        Assert.Equal(data, server.EnvironmentVariables["PLUGIN_DATA"]);
        Assert.Equal(data + "/cache", Assert.Single(server.Arguments));
    }

    [Fact]
    public void HttpAndWorkspaceDeclarationsAreNotExpanded()
    {
        var plugin = WritePlugin(new
        {
            transport = "http",
            url = "https://example.test/${PLUGIN_ROOT}",
            headers = new { X_Plugin = "${PLUGIN_DATA}" }
        });
        var pluginServer = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data")));
        var workspaceServer = new McpServerConfig
        {
            Name = "workspace",
            Command = "${PLUGIN_ROOT}/server",
            Arguments = ["${PLUGIN_DATA}"]
        };

        var servers = PluginMcpServerResolver.BuildEffectiveServers([workspaceServer], [pluginServer]);

        Assert.Equal("https://example.test/${PLUGIN_ROOT}", servers[1].Url);
        Assert.Equal("${PLUGIN_DATA}", servers[1].Headers["X_Plugin"]);
        Assert.Empty(servers[1].EnvironmentVariables);
        Assert.Equal("${PLUGIN_ROOT}/server", servers[0].Command);
        Assert.Equal("${PLUGIN_DATA}", Assert.Single(servers[0].Arguments));
    }

    [Fact]
    public async Task ExpandedPluginArgumentStartsRealMcpProcessFromPathWithSpaces()
    {
        var plugin = WritePlugin(new
        {
            command = "dotnet",
            arguments = new[] { "${PLUGIN_ROOT}/DotCraft.McpTestServer.dll", "environment" },
            envVars = new[] { "plugin_root", "plugin_data" },
            cwd = "${PLUGIN_ROOT}"
        });
        var assembly = McpFixtureProcess.AssemblyPath;
        foreach (var suffix in new[] { ".dll", ".runtimeconfig.json", ".deps.json" })
        {
            var source = Path.ChangeExtension(assembly, null) + suffix;
            File.Copy(source, Path.Combine(plugin.Manifest.RootPath, Path.GetFileName(source)));
        }
        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data")));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var manager = new McpClientManager();

        await manager.ConnectAsync([server], timeout.Token);
        await manager.WaitForStartupCompletionAsync(timeout.Token);

        var status = Assert.Single(await manager.ListStatusesAsync(timeout.Token));
        Assert.True(status.StartupState == "ready", status.LastError);
        var result = await manager.CallToolAsync(server.Name, "environment",
            new Dictionary<string, object?> { ["names"] = new[] { "PLUGIN_ROOT", "PLUGIN_DATA", "plugin_root", "plugin_data" } },
            cancellationToken: timeout.Token);
        var values = JsonSerializer.SerializeToElement(result.StructuredContent);
        Assert.Equal(plugin.Manifest.RootPath, values.GetProperty("PLUGIN_ROOT").GetString());
        Assert.Equal(Path.Combine(_root, "data"), values.GetProperty("PLUGIN_DATA").GetString());
        Assert.Equal(OperatingSystem.IsWindows() ? plugin.Manifest.RootPath : Environment.GetEnvironmentVariable("plugin_root"),
            values.GetProperty("plugin_root").GetString());
        Assert.Equal(OperatingSystem.IsWindows() ? Path.Combine(_root, "data") : Environment.GetEnvironmentVariable("plugin_data"),
            values.GetProperty("plugin_data").GetString());
    }

    [Fact]
    public async Task ConnectionIdentityChangesForStdioOnlyWhenManagedPluginFingerprintChanges()
    {
        var sourcePluginsRoot = Path.Combine(_root, "sources");
        var installedPluginsRoot = Path.Combine(_root, "installed");
        var sourcePlugin = Path.Combine(sourcePluginsRoot, "demo");
        Directory.CreateDirectory(Path.Combine(sourcePlugin, ".craft-plugin"));
        File.WriteAllText(Path.Combine(sourcePlugin, ".craft-plugin", "plugin.json"),
            """{"schemaVersion":1,"id":"demo","version":"1.0.0","displayName":"Demo","description":"Test plugin","capabilities":["mcp"]}""");
        File.WriteAllText(Path.Combine(sourcePlugin, ".mcp.json"),
            JsonSerializer.Serialize(new
            {
                mcpServers = new
                {
                    local = new { command = "node", arguments = new[] { "${PLUGIN_ROOT}/server.js" } },
                    remote = new { transport = "http", url = "https://mcp.example.test/v1" }
                }
            }));
        File.WriteAllText(Path.Combine(sourcePlugin, "server.js"), "console.log('v1');");

        var pluginsConfig = new AppConfig.PluginsConfig { DisableDefaultPluginRegistry = true };
        var deployer = new BuiltInPluginDeployer(installedPluginsRoot, [sourcePluginsRoot], pluginsConfig);
        deployer.DeployPlugin("demo@dotcraft-bundled");

        var installedRoot = Path.Combine(installedPluginsRoot, "demo");
        var dataPath = Path.Combine(_root, "data");
        var v1Plugin = new DiscoveredPlugin(PluginManifestParser.Load(installedRoot).Manifest!, PluginDiscoverySourceKind.UserGlobal, installedRoot, Enabled: true);
        var v1Inherited = McpServerComposition.Compose(
            "thread-1",
            threadServers: null,
            PluginMcpServerLoader.LoadPluginServers(v1Plugin, [], dataPath));
        var v1Stdio = v1Inherited.Single(server => server.Name == "demo:local");
        var v1Http = v1Inherited.Single(server => server.Name == "demo:remote");
        var v1StdioIdentity = await McpConnectionIdentity.CreateAsync(v1Stdio, userDataPath: null, CancellationToken.None);
        var v1HttpIdentity = await McpConnectionIdentity.CreateAsync(v1Http, userDataPath: null, CancellationToken.None);

        File.WriteAllText(Path.Combine(sourcePlugin, "server.js"), "console.log('v2');");
        var diagnostics = new List<PluginDiagnostic>();
        Assert.True(deployer.RefreshPlugin("demo@dotcraft-bundled", diagnostics, requireSourceIdentity: true).Updated);

        var v2Plugin = new DiscoveredPlugin(PluginManifestParser.Load(installedRoot).Manifest!, PluginDiscoverySourceKind.UserGlobal, installedRoot, Enabled: true);
        var v2Inherited = McpServerComposition.Compose(
            "thread-1",
            threadServers: null,
            PluginMcpServerLoader.LoadPluginServers(v2Plugin, [], dataPath));
        var v2Stdio = v2Inherited.Single(server => server.Name == "demo:local");
        var v2Http = v2Inherited.Single(server => server.Name == "demo:remote");
        var v2StdioIdentity = await McpConnectionIdentity.CreateAsync(v2Stdio, userDataPath: null, CancellationToken.None);
        var v2HttpIdentity = await McpConnectionIdentity.CreateAsync(v2Http, userDataPath: null, CancellationToken.None);

        Assert.Equal(v1Stdio.Command, v2Stdio.Command);
        Assert.Equal(v1Stdio.Arguments, v2Stdio.Arguments);
        Assert.False(string.IsNullOrWhiteSpace(v1Stdio.Origin.PluginFingerprint));
        Assert.NotEqual(v1Stdio.Origin.PluginFingerprint, v2Stdio.Origin.PluginFingerprint);
        Assert.NotEqual(v1StdioIdentity.Configuration, v2StdioIdentity.Configuration);
        Assert.Equal(v1HttpIdentity.Configuration, v2HttpIdentity.Configuration);
    }

    [Fact]
    public void LoadPluginServers_ExpandsDotCraftBinVariableInStdioCommand()
    {
        var plugin = WritePlugin(new
        {
            command = "${DOTCRAFT_BIN}",
            arguments = new[] { "oratorio", "mcp" }
        }, "oratorio-mcp");

        var loaded = PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data"));
        var server = Assert.Single(loaded);
        Assert.False(string.IsNullOrWhiteSpace(server.Command));
        Assert.DoesNotContain("${DOTCRAFT_BIN}", server.Command, StringComparison.Ordinal);
        Assert.Equal(["oratorio", "mcp"], server.Arguments);
    }

    [Fact]
    public void LoadPluginServers_AcceptsToolSettingsAndStillRejectsUnknownFields()
    {
        var plugin = WritePlugin(new
        {
            command = "node",
            toolApprovalMode = "writes",
            tools = new { delete_item = new { approvalMode = "prompt" } },
            enabledTools = new[] { "list_items", "delete_item" },
            disabledTools = new[] { "delete_item" }
        });

        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data")));

        Assert.Equal(McpToolApprovalMode.Writes, server.ToolApprovalMode);
        Assert.Equal(McpToolApprovalMode.Prompt, server.Tools!["delete_item"].ApprovalMode);
        Assert.Equal(["list_items", "delete_item"], server.EnabledTools);
        Assert.Equal(["delete_item"], server.DisabledTools);

        var invalid = WritePlugin(new
        {
            command = "node",
            tools = new { delete_item = new { approvalMode = "prompt", outputTokenLimit = 100 } }
        }, "invalid plugin");
        var diagnostics = new List<PluginDiagnostic>();

        Assert.Empty(PluginMcpServerLoader.LoadPluginServers(invalid, diagnostics, Path.Combine(_root, "data")));
        Assert.Contains(diagnostics, diagnostic => diagnostic.Code == "InvalidPluginMcpConfig");
    }

    [Fact]
    public void HttpUserConfigExpandsFromPluginSettingsAndOmitsUnconfiguredServers()
    {
        var workspace = Path.Combine(_root, "workspace-http");
        var bot = Path.Combine(workspace, ".craft");
        var user = Path.Combine(_root, "user-http");
        var paths = DotCraftPaths.Create(workspace, bot, user);
        var pluginRoot = Path.Combine(bot, "plugins", "remote-demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, "settings.schema.json"),
            """
            {
              "fields": [
                { "key": "serverUrl", "type": "text", "defaultValue": "" },
                { "key": "token", "type": "text", "defaultValue": "" }
              ]
            }
            """);
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            """{"schemaVersion":1,"id":"remote-demo","version":"1.0.0","displayName":"Remote Demo","description":"Test plugin","capabilities":["mcp"],"settings":"./settings.schema.json","mcpServers":"./.mcp.json"}""");
        File.WriteAllText(Path.Combine(pluginRoot, ".mcp.json"),
            JsonSerializer.Serialize(new
            {
                mcpServers = new
                {
                    remote = new
                    {
                        transport = "http",
                        url = "${user_config.serverUrl}/api/mcp",
                        headers = new Dictionary<string, string>
                        {
                            ["Authorization"] = "Bearer ${user_config.TOKEN}",
                            ["X-Host-Root"] = "${PLUGIN_ROOT}"
                        }
                    }
                }
            }));

        var config = new AppConfig { Plugins = { DisableDefaultPluginRegistry = true } };
        var emptyServers = PluginMcpServerResolver.LoadEffectiveServers(config, paths, out var emptyDiagnostics);
        Assert.Empty(emptyServers);
        Assert.DoesNotContain(emptyDiagnostics, d => d.Severity != PluginDiagnosticSeverity.Info);

        var manifest = PluginManifestParser.Load(pluginRoot).Manifest!;
        var configStore = new PluginConfigStore(paths);
        configStore.Mutate(manifest, "personal", [
            new PluginConfigMutation("set", "serverUrl", JsonSerializer.SerializeToElement("https://mcp.example.test")),
            new PluginConfigMutation("set", "token", JsonSerializer.SerializeToElement("${user_config.serverUrl}|secret"))
        ]);

        var configuredServers = PluginMcpServerResolver.LoadEffectiveServers(config, paths, out var configuredDiagnostics);
        Assert.DoesNotContain(configuredDiagnostics, d => d.Severity != PluginDiagnosticSeverity.Info);
        var server = Assert.Single(configuredServers);
        Assert.Equal("remote-demo:remote", server.Name);
        Assert.Equal("https://mcp.example.test/api/mcp", server.Url);
        Assert.Equal("Bearer ${user_config.serverUrl}|secret", server.Headers["Authorization"]);
        Assert.Equal("${PLUGIN_ROOT}", server.Headers["X-Host-Root"]);
    }

    [Fact]
    public void StdioUserConfigExpandsAlongsideHostTokensWithoutRescanning()
    {
        var plugin = WriteConfigurablePlugin(
            new
            {
                command = "${PLUGIN_ROOT}/bin/${user_config.binary}",
                arguments = new[] { "--endpoint", "${user_config.endpoint}", "--root", "${PLUGIN_ROOT}" },
                environmentVariables = new Dictionary<string, string> { ["API_KEY"] = "${user_config.apiKey}" }
            },
            """
            {
              "fields": [
                { "key": "binary", "type": "text", "defaultValue": "" },
                { "key": "endpoint", "type": "text", "defaultValue": "" },
                { "key": "apiKey", "type": "text", "defaultValue": "" }
              ]
            }
            """,
            "stdio-user-config");
        var userConfig = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["binary"] = "tool.exe",
            ["endpoint"] = "${PLUGIN_ROOT}/literal",
            ["apiKey"] = "key-123"
        };
        var diagnostics = new List<PluginDiagnostic>();

        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, diagnostics, Path.Combine(_root, "data"), userConfig));

        Assert.Empty(diagnostics);
        Assert.Equal(Path.GetFullPath(Path.Combine(plugin.Manifest.RootPath, "bin", "tool.exe")), server.Command);
        Assert.Equal(["--endpoint", "${PLUGIN_ROOT}/literal", "--root", plugin.Manifest.RootPath], server.Arguments);
        Assert.Equal("key-123", server.EnvironmentVariables["API_KEY"]);
    }

    [Fact]
    public async Task PluginVerifierAcceptsDeclaredUserConfigAndRejectsUndeclaredKey()
    {
        var valid = WriteConfigurablePlugin(
            new
            {
                transport = "http",
                url = "${user_config.serverUrl}/api/mcp",
                headers = new Dictionary<string, string> { ["Authorization"] = "Bearer ${user_config.token}" }
            },
            """
            {
              "fields": [
                { "key": "serverUrl", "type": "text", "defaultValue": "" },
                { "key": "token", "type": "text", "defaultValue": "" }
              ]
            }
            """,
            "verifier-valid");
        var validResult = await PluginVerifier.VerifyAsync(new PluginVerificationRequest(valid.Manifest.RootPath, ForPublish: true));
        Assert.True(validResult.IsValid, string.Join("; ", validResult.Diagnostics.Select(d => $"{d.Code}: {d.Message}")));

        var invalid = WriteConfigurablePlugin(
            new
            {
                transport = "http",
                url = "${user_config.missingField}/api/mcp"
            },
            """
            {
              "fields": [
                { "key": "serverUrl", "type": "text", "defaultValue": "" }
              ]
            }
            """,
            "verifier-invalid");
        var invalidResult = await PluginVerifier.VerifyAsync(new PluginVerificationRequest(invalid.Manifest.RootPath, ForPublish: true));
        Assert.False(invalidResult.IsValid);
        Assert.Contains(invalidResult.Diagnostics, d => d.Code == "UnresolvedPluginMcpSetting");

        var nonScalar = WriteConfigurablePlugin(
            new
            {
                command = "node",
                arguments = new[] { "${user_config.paths}" }
            },
            """
            {
              "fields": [
                { "key": "paths", "type": "stringList", "defaultValue": [] }
              ]
            }
            """,
            "verifier-nonscalar");
        var nonScalarResult = await PluginVerifier.VerifyAsync(new PluginVerificationRequest(nonScalar.Manifest.RootPath, ForPublish: true));
        Assert.False(nonScalarResult.IsValid);
        Assert.Contains(nonScalarResult.Diagnostics, d => d.Code == "UnresolvedPluginMcpSetting");
    }

    private DiscoveredPlugin WriteConfigurablePlugin(object server, string settingsSchemaJson, string directory)
    {
        var root = Path.Combine(_root, directory);
        Directory.CreateDirectory(Path.Combine(root, ".craft-plugin"));
        File.WriteAllText(Path.Combine(root, "settings.schema.json"), settingsSchemaJson);
        Directory.CreateDirectory(Path.Combine(root, "assets"));
        File.WriteAllText(Path.Combine(root, "assets", "logo.svg"), """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>""");
        File.WriteAllText(Path.Combine(root, ".craft-plugin", "plugin.json"),
            """
            {
              "schemaVersion": 1,
              "id": "demo",
              "version": "1.0.0",
              "displayName": "Demo",
              "description": "Test plugin",
              "capabilities": ["mcp"],
              "settings": "./settings.schema.json",
              "mcpServers": "./.mcp.json",
              "interface": {
                "displayName": "Demo",
                "shortDescription": "Demo plugin",
                "developerName": "DotHarness",
                "category": "Productivity",
                "capabilities": ["MCP"],
                "defaultPrompt": "Check demo status.",
                "logo": "./assets/logo.svg",
                "composerIcon": "./assets/logo.svg",
                "websiteUrl": "https://example.test"
              }
            }
            """);
        File.WriteAllText(Path.Combine(root, ".mcp.json"),
            JsonSerializer.Serialize(new { mcpServers = new { demo = server } }));
        var parsed = PluginManifestParser.Load(root);
        Assert.NotNull(parsed.Manifest);
        return new DiscoveredPlugin(parsed.Manifest, PluginDiscoverySourceKind.Workspace, root, Enabled: true);
    }

    private DiscoveredPlugin WritePlugin(object server, string directory = "plugin with spaces")
    {
        var root = Path.Combine(_root, directory);
        Directory.CreateDirectory(Path.Combine(root, ".craft-plugin"));
        File.WriteAllText(Path.Combine(root, ".craft-plugin", "plugin.json"),
            """{"schemaVersion":1,"id":"demo","version":"1.0.0","displayName":"Demo","description":"Test plugin","capabilities":["mcp"]}""");
        File.WriteAllText(Path.Combine(root, ".mcp.json"),
            JsonSerializer.Serialize(new { mcpServers = new { demo = server } }));
        var parsed = PluginManifestParser.Load(root);
        Assert.NotNull(parsed.Manifest);
        return new DiscoveredPlugin(parsed.Manifest, PluginDiscoverySourceKind.Workspace, root, Enabled: true);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }
}
