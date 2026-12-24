using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Lsp;
using DotCraft.Plugins;
using DotCraft.Tools;
using DotCraft.Workspaces;
using System.IO.Compression;
using Xunit;

namespace DotCraft.Core.Tests.Plugins;

public sealed class PluginDiscoveryTests
{
    [Fact]
    public void ManifestParser_AcceptsInterfaceAndSkillsPath()
    {
        var root = NewTempDir();
        var pluginRoot = Path.Combine(root, "demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, "skills", "demo-skill"));
        File.WriteAllText(Path.Combine(pluginRoot, "skills", "demo-skill", "SKILL.md"), "---\nname: demo-skill\n---\n# Demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, "assets"));
        File.WriteAllText(Path.Combine(pluginRoot, "assets", "icon.svg"), "<svg />");
        WriteSkillOnlyPlugin(
            pluginRoot,
            id: "demo-plugin",
            extra: """
,
  "interface": {
    "displayName": "Demo Plugin",
    "shortDescription": "Demo short.",
    "longDescription": "Demo long.",
    "developerName": "DotCraft",
    "category": "Coding",
    "capabilities": ["Read"],
    "defaultPrompt": "Try demo",
    "composerIcon": "./assets/icon.svg",
    "logo": "./assets/icon.svg"
  }
""");

        var result = PluginManifestParser.Load(pluginRoot);

        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        Assert.NotNull(result.Manifest);
        Assert.Equal(
            Path.TrimEndingDirectorySeparator(Path.Combine(pluginRoot, "skills")),
            Path.TrimEndingDirectorySeparator(Assert.Single(result.Manifest!.SkillsPaths)));
        Assert.Equal("Demo Plugin", result.Manifest.Interface?.DisplayName);
        Assert.Equal(Path.Combine(pluginRoot, "assets", "icon.svg"), result.Manifest.Interface?.ComposerIcon);
    }

    [Fact]
    public void ManifestParser_ExplicitHooksSuppressesDefaultHookDiscovery()
    {
        var root = NewTempDir();
        var pluginRoot = Path.Combine(root, "demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "hooks"));
        File.WriteAllText(Path.Combine(pluginRoot, "hooks", "one.json"), HookJson("echo explicit"));
        File.WriteAllText(Path.Combine(pluginRoot, "hooks", "hooks.json"), HookJson("echo default"));
        File.WriteAllText(Path.Combine(pluginRoot, "hooks.json"), HookJson("echo top-level"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            """
{
  "schemaVersion": 1,
  "id": "demo-plugin",
  "version": "1.0.0",
  "displayName": "Demo",
  "description": "Demo plugin.",
  "capabilities": ["hooks"],
  "hooks": "./hooks/one.json"
}
""");

        var result = PluginManifestParser.Load(pluginRoot);

        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        Assert.NotNull(result.Manifest);
        var hooksPath = Assert.Single(result.Manifest!.Hooks!.Paths);
        Assert.Equal(Path.Combine(pluginRoot, "hooks", "one.json"), hooksPath);
    }

    [Fact]
    public void ManifestParser_AcceptsExplicitAndInlineHooks()
    {
        var root = NewTempDir();
        var pluginRoot = Path.Combine(root, "demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "hooks"));
        File.WriteAllText(Path.Combine(pluginRoot, "hooks", "one.json"), HookJson("echo one"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            """
{
  "schemaVersion": 1,
  "id": "demo-plugin",
  "version": "1.0.0",
  "displayName": "Demo",
  "description": "Demo plugin.",
  "capabilities": ["hooks"],
  "hooks": [
    "./hooks/one.json",
    {
      "hooks": {
        "Stop": [
          {
            "hooks": [
              { "type": "command", "command": "echo inline" }
            ]
          }
        ]
      }
    }
  ]
}
""");

        var result = PluginManifestParser.Load(pluginRoot);

        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        Assert.NotNull(result.Manifest);
        Assert.Equal(Path.Combine(pluginRoot, "hooks", "one.json"), Assert.Single(result.Manifest!.Hooks!.Paths));
        Assert.Single(result.Manifest.Hooks.Inline);
    }

    [Fact]
    public void HooksLoader_DiscoversPluginHooksWithTrustState()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "demo");
        WriteHookOnlyPlugin(
            pluginRoot,
            id: "demo-plugin",
            command: "dotnet ${PLUGIN_ROOT}/hooks/check.dll");
        var config = new AppConfig();

        var paths = CreatePaths(root, workspace, botPath);
        var first = new HooksLoader(paths).Discover(config, workspace);

        var hook = Assert.Single(first.Hooks);
        Assert.Equal("demo-plugin:hooks/hooks.json:pre_tool_use:0:0", hook.Key);
        Assert.Equal(HookSources.Plugin, hook.Source);
        Assert.Equal("demo-plugin", hook.PluginId);
        Assert.Equal("Bash(git commit:*)", hook.Condition);
        Assert.Equal("async", hook.ExecutionMode);
        Assert.True(hook.AsyncRewake);
        Assert.Equal(HookTrustStatuses.Untrusted, hook.TrustStatus);
        Assert.Contains(pluginRoot, hook.Command);
        Assert.Empty(first.RuntimeConfig.Hooks);

        config.Hooks.State[hook.Key] = new HookStateConfig { TrustedHash = hook.CurrentHash };

        var trusted = new HooksLoader(paths).Discover(config, workspace);

        var trustedHook = Assert.Single(trusted.Hooks);
        Assert.Equal(HookTrustStatuses.Trusted, trustedHook.TrustStatus);
        var group = Assert.Single(trusted.RuntimeConfig.Hooks[nameof(HookEvent.PreToolUse)]);
        var runtimeHook = Assert.Single(group.Hooks);
        Assert.Equal(pluginRoot, runtimeHook.EnvironmentVariables["PLUGIN_ROOT"]);
        Assert.Equal(PluginDataPaths.Resolve(paths, "demo-plugin"), runtimeHook.EnvironmentVariables["PLUGIN_DATA"]);
        Assert.Equal(2, runtimeHook.EnvironmentVariables.Count);
        Assert.Equal("Bash(git commit:*)", runtimeHook.If);
        Assert.Equal("demo-plugin", runtimeHook.PluginId);
    }

    [Fact]
    public void ManifestParser_RejectsLegacyNativeToolOnlyManifest()
    {
        var root = NewTempDir();
        var pluginRoot = Path.Combine(root, "demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            """
{
  "schemaVersion": 1,
  "id": "demo-plugin",
  "version": "1.0.0",
  "displayName": "Demo",
  "description": "Demo plugin.",
  "capabilities": ["tool"],
  "functions": [
    {
      "namespace": "demo",
      "name": "EchoText",
      "description": "Legacy function.",
      "inputSchema": { "type": "object" },
      "backend": { "kind": "builtin", "providerId": "demo", "functionName": "EchoText" }
    }
  ]
}
""");

        var result = PluginManifestParser.Load(pluginRoot);

        Assert.Null(result.Manifest);
        Assert.Contains(result.Diagnostics, d => d.Code == "UnsupportedPluginNativeTools");
        Assert.Contains(result.Diagnostics, d => d.Code == "MissingPluginCapabilities");
    }

    [Fact]
    public void PluginMcpServerLoader_LoadsEnabledPluginServersWithPluginRootCwd()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "demo");
        WriteMcpOnlyPlugin(pluginRoot, id: "demo-plugin");
        var config = new AppConfig();

        var servers = PluginMcpServerLoader.LoadEnabledPluginServers(
            config,
            workspace,
            botPath,
            out var diagnostics);

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var server = Assert.Single(servers);
        Assert.Equal("demo-plugin:review", server.Name);
        Assert.Equal("stdio", server.Transport);
        Assert.Equal("node", server.Command);
        Assert.Equal(["server.js"], server.Arguments);
        Assert.Equal(Path.Combine(pluginRoot, "server"), server.Cwd);
    }

    [Fact]
    public void PluginLspServerLoader_LoadsEnabledPluginServersWithOrigin()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "demo");
        WriteLspOnlyPlugin(pluginRoot, id: "demo-plugin");
        var config = new AppConfig();

        var servers = PluginLspServerLoader.LoadEnabledPluginServers(
            config,
            CreatePaths(root, workspace, botPath),
            out var diagnostics);

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var server = Assert.Single(servers);
        Assert.Equal("demo-plugin:csharp", server.Name);
        Assert.Equal("stdio", server.Transport);
        Assert.Equal("csharp-ls", server.Command);
        Assert.Equal(["--stdio"], server.Arguments);
        Assert.Equal("csharp", server.ExtensionToLanguage[".cs"]);
        Assert.True(server.ReadOnly);
        Assert.Equal("plugin", server.Origin.Kind);
        Assert.Equal("demo-plugin", server.Origin.PluginId);
        Assert.Equal("csharp", server.Origin.DeclaredName);
        Assert.Equal(pluginRoot, server.EnvironmentVariables["PLUGIN_ROOT"]);
    }

    [Fact]
    public void PluginLspServerLoader_ExpandsPluginVariables()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "demo");
        WriteLspOnlyPlugin(
            pluginRoot,
            id: "demo-plugin",
            lspJson:
            """
{
  "lspServers": {
    "csharp": {
      "transport": "stdio",
      "command": "${PLUGIN_ROOT}/server/bin/csharp-ls",
      "arguments": ["--cache", "${PLUGIN_DATA}/cache"],
      "environmentVariables": {
        "PLUGIN_HOME": "${PLUGIN_ROOT}",
        "PLUGIN_CACHE": "${PLUGIN_DATA}/cache"
      },
      "extensionToLanguage": {
        ".cs": "csharp"
      }
    }
  }
}
""");
        var config = new AppConfig();

        var servers = PluginLspServerLoader.LoadEnabledPluginServers(
            config,
            CreatePaths(root, workspace, botPath),
            out var diagnostics);

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var server = Assert.Single(servers);
        Assert.Equal(Path.Combine(pluginRoot, "server", "bin", "csharp-ls"), server.Command);
        Assert.Equal(server.EnvironmentVariables["PLUGIN_DATA"] + "/cache", server.Arguments[1]);
        Assert.Equal(pluginRoot, server.EnvironmentVariables["PLUGIN_HOME"]);
        Assert.Equal(
            server.EnvironmentVariables["PLUGIN_DATA"] + "/cache",
            server.EnvironmentVariables["PLUGIN_CACHE"]);
    }

    [Fact]
    public void PluginLspServerLoader_RejectsEscapingPluginRelativeCommand()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "demo");
        WriteLspOnlyPlugin(
            pluginRoot,
            id: "demo-plugin",
            lspJson:
            """
{
  "lspServers": {
    "csharp": {
      "transport": "stdio",
      "command": "./../outside/csharp-ls",
      "extensionToLanguage": {
        ".cs": "csharp"
      }
    }
  }
}
""");
        var config = new AppConfig();

        var servers = PluginLspServerLoader.LoadEnabledPluginServers(
            config,
            workspace,
            botPath,
            out var diagnostics);

        Assert.Empty(servers);
        Assert.Contains(diagnostics, d => d.Code == "InvalidPluginLspServer");
    }

    [Theory]
    [InlineData("cpp-lsp", "cpp", "./server/clangd/bin/clangd", "server", "clangd", "bin", "clangd")]
    public void SkillAndLspPlugins_LoadRelativeServerCommandWithoutBundledServerBinary(
        string pluginId,
        string serverName,
        string command,
        params string[] commandSegments)
    {
        var pluginRoot = Path.Combine(NewTempDir(), pluginId);
        WriteSkillAndLspPlugin(
            pluginRoot,
            pluginId,
            serverName,
            command,
            serverName == "cpp" ? ".cpp" : ".cs",
            serverName);
        var workspace = Path.Combine(NewTempDir(), "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var config = new AppConfig();
        config.Plugins.PluginRoots.Add(pluginRoot);

        var servers = PluginLspServerLoader.LoadEnabledPluginServers(
            config,
            workspace,
            botPath,
            out var diagnostics);

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var server = Assert.Single(servers);
        Assert.Equal(Path.Combine(new[] { pluginRoot }.Concat(commandSegments).ToArray()), server.Command);
    }

    [Fact]
    public void PluginLspServerResolver_WorkspaceServerShadowsPluginRuntimeName()
    {
        var diagnostics = new List<PluginDiagnostic>();
        var pluginServer = new LspServerConfig
        {
            Name = "demo-plugin:csharp",
            Command = "csharp-ls",
            ExtensionToLanguage = new Dictionary<string, string> { [".cs"] = "csharp" },
            Origin = LspServerOrigin.Plugin("demo-plugin", "Demo", "csharp")
        };
        var workspaceServer = new LspServerConfig
        {
            Name = "demo-plugin:csharp",
            Command = "custom-csharp-ls",
            ExtensionToLanguage = new Dictionary<string, string> { [".cs"] = "csharp" }
        };

        var effective = PluginLspServerResolver.BuildEffectiveServers([workspaceServer], [pluginServer]);
        var summaries = PluginLspServerResolver.BuildPluginLspServerSummaries(
            [
                new DiscoveredPlugin(
                    new PluginManifest
                    {
                        SchemaVersion = 1,
                        Id = "demo-plugin",
                        DisplayName = "Demo",
                        RootPath = NewTempDir(),
                        ManifestPath = Path.Combine(NewTempDir(), ".craft-plugin", "plugin.json")
                    },
                    PluginDiscoverySourceKind.Workspace,
                    NewTempDir(),
                    Enabled: true)
            ],
            [workspaceServer],
            diagnostics,
            pluginServersByPluginId: new Dictionary<string, IReadOnlyList<LspServerConfig>>
            {
                ["demo-plugin"] = [pluginServer]
            });

        var server = Assert.Single(effective);
        Assert.Equal("custom-csharp-ls", server.Command);
        var summary = Assert.Single(summaries["demo-plugin"]);
        Assert.False(summary.Active);
        Assert.Equal("workspace", summary.ShadowedBy);
    }

    [Fact]
    public void ManifestParser_RejectsManifestWithoutSupportedCapabilities()
    {
        var root = NewTempDir();
        var pluginRoot = Path.Combine(root, "demo");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            """
{
  "schemaVersion": 1,
  "id": "demo-plugin",
  "version": "1.0.0",
  "displayName": "Demo",
  "description": "Demo plugin.",
  "capabilities": ["test"]
}
""");

        var result = PluginManifestParser.Load(pluginRoot);

        Assert.Null(result.Manifest);
        Assert.Contains(result.Diagnostics, d => d.Code == "MissingPluginCapabilities");
    }

    [Theory]
    [InlineData("\"paths\": { \"asset\": \"./../secret.txt\" }")]
    [InlineData("\"capabilities\": [\"hooks\"], \"hooks\": \"./../hooks.json\"")]
    [InlineData("\"capabilities\": [\"skill\"], \"skills\": \"../skills\"")]
    public void ManifestParser_RejectsAnyParentPathSegment(string field)
    {
        var root = NewTempDir();
        WriteInterfaceOnlyPlugin(Path.Combine(root, "demo"), id: "demo-plugin", extra: ",\n  " + field);

        var result = PluginManifestParser.Load(Path.Combine(root, "demo"));

        Assert.Null(result.Manifest);
        Assert.Contains(result.Diagnostics, d => d.Code == "InvalidPluginManifestPath");
    }

    [Fact]
    public void BuiltInPluginDeployer_DeploysDiscoverablePluginContents()
    {
        var root = NewTempDir();
        var sourceRoot = CreateBundledPluginSourceRoot();
        var deployer = new BuiltInPluginDeployer(root, [sourceRoot]);

        var diagnostics = deployer.Deploy();

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var browser = PluginManifestParser.Load(Path.Combine(root, "browser"));
        Assert.Equal("browser", browser.Manifest?.Id);
        Assert.NotEmpty(browser.Manifest!.SkillsPaths);
        Assert.StartsWith(
            "filesystem;sha256:",
            File.ReadAllText(Path.Combine(root, "browser", BuiltInPluginDeployer.MarkerFile)),
            StringComparison.Ordinal);
    }

    [Fact]
    public void BuiltInPluginCatalog_DiscoversSourceRegistryPluginFromArchiveSnapshot()
    {
        var root = NewTempDir();
        var registryRoot = Path.Combine(root, "registry");
        WriteRegistryMarketplace(registryRoot, "registry-archive");
        WriteSkillOnlyPlugin(Path.Combine(registryRoot, "plugins", "registry-archive"), id: "registry-archive", displayName: "Registry Archive");
        var zipPath = Path.Combine(root, "registry.zip");
        ZipFile.CreateFromDirectory(registryRoot, zipPath);
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = zipPath });

        var result = new BuiltInPluginCatalog([], config.Plugins, root).Discover();

        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var plugin = Assert.Single(result.Plugins);
        Assert.Equal("registry-archive", plugin.Manifest.Id);
        Assert.Equal("Registry Archive", plugin.Manifest.DisplayName);
        Assert.Single(Directory.GetDirectories(Path.Combine(root, "cache", PluginRegistryArchiveCache.CacheDirectory)));
    }

    [Fact]
    public void BuiltInPluginCatalog_DisableDefaultRegistryIgnoresHostDefaultUrl()
    {
        var root = NewTempDir();
        var registryRoot = Path.Combine(root, "registry");
        WriteRegistryMarketplace(registryRoot, "default-demo");
        WriteSkillOnlyPlugin(Path.Combine(registryRoot, "plugins", "default-demo"), id: "default-demo");
        const string defaultRegistryEnv = "DOTCRAFT_DEFAULT_PLUGIN_REGISTRY_URL";
        var previous = Environment.GetEnvironmentVariable(defaultRegistryEnv);
        try
        {
            Environment.SetEnvironmentVariable(defaultRegistryEnv, registryRoot);
            var config = new AppConfig();
            config.Plugins.DisableDefaultPluginRegistry = true;

            var result = new BuiltInPluginCatalog([], config.Plugins).Discover();

            Assert.Empty(result.Plugins);
        }
        finally
        {
            Environment.SetEnvironmentVariable(defaultRegistryEnv, previous);
        }
    }

    [Theory]
    [InlineData("./../demo", "local", "AVAILABLE", "demo", "InvalidPluginRegistryEntryPath")]
    [InlineData(null, "local", "AVAILABLE", "manifest-demo", "PluginRegistryManifestIdMismatch")]
    [InlineData(null, "local", "NOT_AVAILABLE", "demo", "PluginRegistryEntryNotAvailable")]
    public void BuiltInPluginCatalog_RejectsInvalidRegistryEntries(
        string? sourcePath,
        string sourceKind,
        string? policyInstallation,
        string manifestId,
        string expectedCode)
    {
        var root = NewTempDir();
        var registryRoot = Path.Combine(root, "registry");
        WriteRegistryMarketplace(registryRoot, "demo", sourcePath, sourceKind, policyInstallation);
        var pluginRoot = sourcePath == null ? Path.Combine(registryRoot, "plugins", "demo") : Path.Combine(root, "demo");
        WriteSkillOnlyPlugin(pluginRoot, id: manifestId);
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = registryRoot });

        var result = new BuiltInPluginCatalog([], config.Plugins).Discover();

        Assert.Empty(result.Plugins);
        Assert.Contains(result.Diagnostics, d => d.Code == expectedCode);
    }

    [Fact]
    public void BuiltInPluginCatalog_RejectsPlainHttpAndNeverDownloadsHttpsRegistryArchives()
    {
        var root = NewTempDir();
        var http = new AppConfig();
        http.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = "http://example.test/registry.zip" });
        var https = new AppConfig();
        https.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = "https://127.0.0.1:9/registry.zip" });

        var rejected = new BuiltInPluginCatalog([], http.Plugins).Discover();
        var accepted = new BuiltInPluginCatalog([], https.Plugins, Path.Combine(root, "user-data")).Discover();

        Assert.Empty(rejected.Plugins);
        Assert.Contains(rejected.Diagnostics, d => d.Code == "InvalidPluginRegistrySourceUrl");
        Assert.Empty(accepted.Plugins);
        Assert.DoesNotContain(accepted.Diagnostics, d => d.Code == "InvalidPluginRegistrySourceUrl");
        Assert.Contains(accepted.Diagnostics, d => d.Code == "PluginRegistrySnapshotMissing");
        Assert.DoesNotContain(
            rejected.Diagnostics.Concat(accepted.Diagnostics),
            d => d.Code == "PluginRegistryDownloadFailed");
    }

    [Fact]
    public void BuiltInPluginDeployer_DeploysSourceRegistryPlugin()
    {
        var root = NewTempDir();
        var registryRoot = Path.Combine(root, "registry");
        var workspacePluginsRoot = Path.Combine(root, "workspace", ".craft", "plugins");
        WriteRegistryMarketplace(registryRoot, "registry-install");
        WriteSkillOnlyPlugin(Path.Combine(registryRoot, "plugins", "registry-install"), id: "registry-install");
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = registryRoot });

        var diagnostics = new BuiltInPluginDeployer(workspacePluginsRoot, [], config.Plugins)
            .DeployPlugin("registry-install@test-registry");

        Assert.DoesNotContain(diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        Assert.True(File.Exists(Path.Combine(workspacePluginsRoot, "registry-install", ".craft-plugin", "plugin.json")));
        Assert.StartsWith(
            "filesystem;sha256:",
            File.ReadAllText(Path.Combine(workspacePluginsRoot, "registry-install", BuiltInPluginDeployer.MarkerFile)),
            StringComparison.Ordinal);
    }

    [Fact]
    public void Discovery_LeavesInstalledManagedBuiltInPluginsUnchanged()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(root, "global", "chrome");
        WriteInterfaceOnlyPlugin(pluginRoot, id: "chrome", displayName: "Stale Chrome");
        File.WriteAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile), "0.0.0.0");

        var result = new PluginDiscoveryService(Path.Combine(root, "global"), [CreateBundledPluginSourceRoot()])
            .DiscoverAll(new AppConfig(), workspace, botPath);

        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var plugin = Assert.Single(result.Plugins, candidate => candidate.Manifest.Id == "chrome");
        Assert.Equal("Stale Chrome", plugin.Manifest.DisplayName);
        Assert.False(File.Exists(Path.Combine(pluginRoot, "scripts", "extension-id.json")));
        Assert.Equal("0.0.0.0", File.ReadAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile)));
    }

    [Fact]
    public void Discovery_ReportsAnUnavailableMarketplaceSourceOnce()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        foreach (var id in new[] { "browser", "chrome", "dotcraft" })
        {
            var pluginRoot = Path.Combine(root, "global", id);
            WriteInterfaceOnlyPlugin(pluginRoot, id: id);
            File.WriteAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile), "0.0.0.0");
        }

        var missingRoot = Path.Combine(root, "marketplace-that-moved");
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig
        {
            Name = "gone",
            SourceType = "local",
            Url = missingRoot
        });

        var result = new PluginDiscoveryService(Path.Combine(root, "global"), [CreateBundledPluginSourceRoot()])
            .DiscoverAll(config, workspace, botPath);

        var diagnostic = Assert.Single(result.Diagnostics, d => d.Code == "PluginRegistrySourceMissing");
        Assert.Equal(PluginDiagnosticSeverity.Warning, diagnostic.Severity);
        Assert.Equal(missingRoot, diagnostic.Path);
        Assert.Equal("gone", diagnostic.Parameters["marketplace"].GetString());
    }

    [Fact]
    public void Discovery_DoesNotOverwriteInstalledManagedDotnetBundle()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(root, "global", "chrome");
        WriteInterfaceOnlyPlugin(
            pluginRoot,
            id: "chrome",
            displayName: "Pinned Dotnet Chrome",
            extra: ",\n  \"dotnet\": { \"minHostVersion\": \"0.0.0\", \"entryAssembly\": \"./lib/Chrome.dll\", \"entryType\": \"Chrome.Plugin\" }");
        File.WriteAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile), "stale");

        var result = new PluginDiscoveryService(Path.Combine(root, "global"), [CreateBundledPluginSourceRoot()])
            .DiscoverAll(new AppConfig(), workspace, botPath);

        var plugin = Assert.Single(result.Plugins, candidate => candidate.Manifest.Id == "chrome");
        Assert.NotNull(plugin.Manifest.Dotnet);
        Assert.Equal("Pinned Dotnet Chrome", plugin.Manifest.DisplayName);
        Assert.Equal("stale", File.ReadAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile)));
        Assert.False(File.Exists(Path.Combine(pluginRoot, "scripts", "extension-id.json")));
    }

    [Fact]
    public void Discovery_LeavesInstalledManagedRegistryPluginsUnchanged()
    {
        var root = NewTempDir();
        var userDataPath = Path.Combine(root, "user-data");
        var registryRoot = Path.Combine(root, "registry");
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(userDataPath, "plugins", "registry-archive");
        WriteRegistryMarketplace(registryRoot, "registry-archive");
        WriteSkillOnlyPlugin(
            Path.Combine(registryRoot, "plugins", "registry-archive"),
            id: "registry-archive",
            displayName: "Registry Archive");
        var zipPath = Path.Combine(root, "registry.zip");
        ZipFile.CreateFromDirectory(registryRoot, zipPath);
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = zipPath });
        _ = new BuiltInPluginCatalog([], config.Plugins, userDataPath).Discover();
        WriteSkillOnlyPlugin(pluginRoot, id: "registry-archive", displayName: "Stale Registry Archive");
        File.WriteAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile), "stale");

        var result = new PluginDiscoveryService(Path.Combine(userDataPath, "plugins"), [], userDataPath)
            .DiscoverAll(config, workspace, botPath);

        Assert.DoesNotContain(result.Diagnostics, diagnostic => diagnostic.Code == "BuiltInPluginNotFound");
        var plugin = Assert.Single(result.Plugins, candidate => candidate.Manifest.Id == "registry-archive");
        Assert.Equal("Stale Registry Archive", plugin.Manifest.DisplayName);
        Assert.Equal("stale", File.ReadAllText(Path.Combine(pluginRoot, BuiltInPluginDeployer.MarkerFile)));
    }

    [Fact]
    public void BuiltInPluginDeployer_DoesNotOverwriteUserOwnedPlugin()
    {
        var root = NewTempDir();
        var userPlugin = Path.Combine(root, "browser");
        Directory.CreateDirectory(userPlugin);
        File.WriteAllText(Path.Combine(userPlugin, "owned.txt"), "mine");

        var diagnostics = new BuiltInPluginDeployer(root, [CreateBundledPluginSourceRoot()]).Deploy();

        Assert.True(File.Exists(Path.Combine(userPlugin, "owned.txt")));
        Assert.False(File.Exists(Path.Combine(userPlugin, ".builtin")));
        Assert.Contains(diagnostics, d => d.Code == "BuiltInPluginUserOwned");
    }

    [Fact]
    public void Discovery_UsesWorkspaceThenExplicitThenGlobalPrecedence()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var explicitRoot = Path.Combine(root, "explicit");
        var globalRoot = Path.Combine(root, "global");
        WriteInterfaceOnlyPlugin(Path.Combine(globalRoot, "demo"), id: "demo", displayName: "Global");
        WriteInterfaceOnlyPlugin(Path.Combine(explicitRoot, "demo"), id: "demo", displayName: "Explicit");
        WriteInterfaceOnlyPlugin(Path.Combine(botPath, "plugins", "demo"), id: "demo", displayName: "Workspace");
        var config = new AppConfig();
        config.Plugins.PluginRoots.Add(explicitRoot);

        var result = new PluginDiscoveryService(globalRoot).Discover(config, workspace, botPath);

        var plugin = Assert.Single(result.Plugins);
        Assert.Equal("Workspace", plugin.Manifest.DisplayName);
        Assert.Contains(result.Diagnostics, d => d.Code == "DuplicatePluginId");
    }

    [Fact]
    public void Discovery_LocalPluginsAreEnabledByDefaultAndDisabledPluginsOverride()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        WriteInterfaceOnlyPlugin(Path.Combine(botPath, "plugins", "demo"), id: "demo");
        var config = new AppConfig();

        var enabled = new PluginDiscoveryService(Path.Combine(root, "global")).Discover(config, workspace, botPath);
        config.Plugins.DisabledPlugins.Add("demo");
        var disabled = new PluginDiscoveryService(Path.Combine(root, "global")).Discover(config, workspace, botPath);

        Assert.Single(enabled.Plugins);
        Assert.Empty(disabled.Plugins);
        Assert.Contains(disabled.Diagnostics, d => d.Code == "PluginDisabled");
    }

    [Fact]
    public async Task Snapshot_KeepsTheFirstOfDuplicateCanonicalPluginNames()
    {
        var invoker = new NoopPluginInvoker();
        var sources = new IToolSource[]
        {
            new PluginToolSource("plugin-a", [new PluginToolRegistration(Descriptor("plugin-a", "SameName"), invoker)]),
            new PluginToolSource("plugin-b", [new PluginToolRegistration(Descriptor("plugin-b", "SameName"), invoker)])
        };

        var snapshot = await new EffectiveToolSnapshotBuilder().BuildAsync(
            sources,
            new ToolPlanningContext("thread_1", "turn_1", NewTempDir(), NewTempDir(), null, [], 1));

        Assert.Equal("plugin-a", Assert.Single(snapshot.Registrations).Value.Definition.Provenance.SourceId);
        var diagnostic = Assert.Single(snapshot.Diagnostics);
        Assert.Equal(ToolSnapshotDiagnosticCodes.DuplicateCanonicalName, diagnostic.Code);
        Assert.Equal(2, diagnostic.Provenances.Count);
    }

    private static PluginFunctionDescriptor Descriptor(string pluginId, string name) =>
        new()
        {
            PluginId = pluginId,
            Name = name,
            Description = name,
            InputSchema = new System.Text.Json.Nodes.JsonObject { ["type"] = "object" }
        };

    private static string NewTempDir()
    {
        var root = Path.Combine(Path.GetTempPath(), "dotcraft-plugin-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        return root;
    }

    private static DotCraftPaths CreatePaths(string root, string workspacePath, string dataPath) =>
        new(workspacePath, dataPath, Path.Combine(root, "user-data"));

    private static void WriteSkillOnlyPlugin(
        string pluginRoot,
        string id,
        string displayName = "Demo",
        string extra = "")
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "skills", "demo-skill"));
        File.WriteAllText(
            Path.Combine(pluginRoot, "skills", "demo-skill", "SKILL.md"),
            "---\nname: demo-skill\ndescription: Demo skill\n---\n# Demo");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Demo plugin.",
  "capabilities": ["skill"],
  "skills": "./skills/"{{extra}}
}
""");
    }

    private static void WriteRegistryMarketplace(
        string registryRoot,
        string pluginId,
        string? sourcePath = null,
        string sourceKind = "local",
        string? policyInstallation = "AVAILABLE")
    {
        Directory.CreateDirectory(Path.Combine(registryRoot, ".craft", "plugins"));
        var policy = policyInstallation == null
            ? """
,
      "policy": {
        "authentication": "ON_INSTALL"
      }
"""
            : $$"""
,
      "policy": {
        "installation": "{{policyInstallation}}",
        "authentication": "ON_INSTALL"
      }
""";
        File.WriteAllText(
            Path.Combine(registryRoot, ".craft", "plugins", "marketplace.json"),
            $$"""
{
  "name": "test-registry",
  "interface": {
    "displayName": "Test Registry"
  },
  "plugins": [
    {
      "name": "{{pluginId}}",
      "source": {
        "source": "{{sourceKind}}",
        "path": "{{sourcePath ?? "./plugins/" + pluginId}}"
      }{{policy}},
      "category": "Testing"
    }
  ]
}
""");
    }

    private static void WriteMcpOnlyPlugin(
        string pluginRoot,
        string id,
        string displayName = "Demo")
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Demo plugin.",
  "capabilities": ["mcp"]
}
""");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".mcp.json"),
            """
{
  "mcpServers": {
    "review": {
      "transport": "stdio",
      "command": "node",
      "arguments": ["server.js"],
      "cwd": "./server"
    }
  }
}
""");
    }

    private static void WriteSkillAndLspPlugin(
        string pluginRoot,
        string id,
        string serverName,
        string command,
        string extension = ".cs",
        string language = "csharp")
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "skills", id));
        File.WriteAllText(
            Path.Combine(pluginRoot, "skills", id, "SKILL.md"),
            $$"""
---
name: {{id}}
description: Test skill
---
# {{id}}
""");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "Demo",
  "description": "Demo plugin.",
  "capabilities": ["skill", "lsp"],
  "skills": "./skills/",
  "lspServers": "./.lsp.json"
}
""");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".lsp.json"),
            $$"""
{
  "lspServers": {
    "{{serverName}}": {
      "transport": "stdio",
      "command": "{{command}}",
      "extensionToLanguage": {
        "{{extension}}": "{{language}}"
      }
    }
  }
}
""");
    }

    private static void WriteLspOnlyPlugin(
        string pluginRoot,
        string id,
        string displayName = "Demo",
        string? lspJson = null)
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Demo plugin.",
  "capabilities": ["lsp"]
}
""");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".lsp.json"),
            lspJson ??
            """
{
  "lspServers": {
    "csharp": {
      "transport": "stdio",
      "command": "csharp-ls",
      "arguments": ["--stdio"],
      "extensionToLanguage": {
        ".cs": "csharp"
      }
    }
  }
}
""");
    }

    private static string CreateBundledPluginSourceRoot()
    {
        var root = NewTempDir();
        WriteNamedSkillPlugin(Path.Combine(root, "browser"), "browser", "Browser", "browser");
        WriteNamedSkillPlugin(Path.Combine(root, "chrome"), "chrome", "Chrome", "chrome");
        var chromeScripts = Path.Combine(root, "chrome", "scripts");
        Directory.CreateDirectory(chromeScripts);
        File.WriteAllText(Path.Combine(chromeScripts, "extension-id.json"), "fixture-extension");

        WriteNamedSkillPlugin(
            Path.Combine(root, "dotcraft"),
            "dotcraft",
            "DotCraft",
            "dotcraft-error-diagnosis");
        return root;
    }

    private static void WriteNamedSkillPlugin(string pluginRoot, string id, string displayName, string skillName)
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "skills", skillName));
        File.WriteAllText(
            Path.Combine(pluginRoot, "skills", skillName, "SKILL.md"),
            $"---\nname: {skillName}\ndescription: Test skill\n---\n# {displayName}");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Test bundled plugin.",
  "capabilities": ["skill"],
  "skills": "./skills/",
  "interface": {
    "displayName": "{{displayName}}",
    "shortDescription": "Test bundled plugin",
    "developerName": "DotCraft",
    "category": "Testing",
    "capabilities": ["Skill"]
  }
}
""");
    }

    private static void WriteInterfaceOnlyPlugin(
        string pluginRoot,
        string id,
        string displayName = "Demo",
        string extra = "")
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Demo plugin.",
  "interface": {
    "displayName": "Demo Plugin",
    "shortDescription": "Demo short.",
    "developerName": "DotCraft",
    "category": "Coding",
    "capabilities": ["Metadata"],
    "defaultPrompt": "Try demo"
  }{{extra}}
}
""");
    }

    private static void WriteHookOnlyPlugin(
        string pluginRoot,
        string id,
        string displayName = "Demo",
        string command = "echo plugin hook")
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "hooks"));
        File.WriteAllText(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""
{
  "schemaVersion": 1,
  "id": "{{id}}",
  "version": "1.0.0",
  "displayName": "{{displayName}}",
  "description": "Demo hook plugin.",
  "capabilities": ["hooks"]
}
""");
        File.WriteAllText(Path.Combine(pluginRoot, "hooks", "hooks.json"), HookJson(command));
    }

    private static string HookJson(string command) =>
        $$"""
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Shell",
        "hooks": [
          {
            "type": "command",
            "command": "{{command}}",
            "timeout": 7,
            "if": "Bash(git commit:*)",
            "async": true,
            "asyncRewake": true,
            "rewakeMessage": "Review feedback",
            "rewakeSummary": "Review found issues"
          }
        ]
      }
    ]
  }
}
""";

    private sealed class NoopPluginInvoker : IPluginToolInvoker
    {
        public ValueTask<PluginFunctionInvocationResult> InvokeAsync(
            PluginToolInvocationContext context,
            CancellationToken cancellationToken) =>
            ValueTask.FromResult(new PluginFunctionInvocationResult());
    }

    [Fact]
    public void DiscoverAll_CachesRepeatedCallsAndInvalidatesOnManifestChange()
    {
        var workspace = NewTempDir();
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "cached-demo");
        WriteSkillOnlyPlugin(pluginRoot, id: "cached-demo", displayName: "Before");
        var config = new AppConfig();
        var service = new PluginDiscoveryService(builtInPluginSourceRoots: []);

        var first = service.DiscoverAll(config, workspace, botPath);
        var second = service.DiscoverAll(config, workspace, botPath);
        Assert.Same(first, second);
        Assert.Equal("Before", Assert.Single(first.Plugins).Manifest.DisplayName);

        WriteSkillOnlyPlugin(pluginRoot, id: "cached-demo", displayName: "After Updated");
        var third = service.DiscoverAll(config, workspace, botPath);
        Assert.NotSame(first, third);
        Assert.Equal("After Updated", Assert.Single(third.Plugins).Manifest.DisplayName);
    }

    [Fact]
    public void DiscoverAll_DoesNotCacheParseErrorAndRecoversAfterFix()
    {
        var workspace = NewTempDir();
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "broken-demo");
        var manifestPath = Path.Combine(pluginRoot, ".craft-plugin", "plugin.json");
        Directory.CreateDirectory(Path.GetDirectoryName(manifestPath)!);
        File.WriteAllText(manifestPath, "{ invalid json");
        var config = new AppConfig();
        var service = new PluginDiscoveryService(builtInPluginSourceRoots: []);

        var broken = service.DiscoverAll(config, workspace, botPath);
        Assert.Empty(broken.Plugins);
        Assert.Contains(broken.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);

        WriteSkillOnlyPlugin(pluginRoot, id: "broken-demo", displayName: "Repaired");
        var repaired = service.DiscoverAll(config, workspace, botPath);
        Assert.Equal("Repaired", Assert.Single(repaired.Plugins).Manifest.DisplayName);
        Assert.DoesNotContain(repaired.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
    }

    [Fact]
    public void DiscoverAll_InvalidatesCacheOnSettingsDescriptorAndMarketplaceChanges()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "settings-demo");
        WriteSkillOnlyPlugin(pluginRoot, id: "settings-demo", extra: ",\n  \"settings\": \"./settings.json\"");
        var settingsPath = Path.Combine(pluginRoot, "settings.json");
        File.WriteAllText(settingsPath, """{"fields":[{"key":"mode","type":"text"}]}""");

        var marketplaceRoot = Path.Combine(root, "marketplace");
        WriteRegistryMarketplace(marketplaceRoot, "market-plugin");
        WriteSkillOnlyPlugin(Path.Combine(marketplaceRoot, "plugins", "market-plugin"), id: "market-plugin");

        var zipSource = Path.Combine(root, "zip-source");
        WriteRegistryMarketplace(zipSource, "zip-plugin");
        WriteSkillOnlyPlugin(Path.Combine(zipSource, "plugins", "zip-plugin"), id: "zip-plugin", displayName: "Zip V1");
        var zipPath = Path.Combine(root, "registry.zip");
        ZipFile.CreateFromDirectory(zipSource, zipPath);

        var userData = Path.Combine(root, "user-data");
        var config = new AppConfig();
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = marketplaceRoot });
        config.Plugins.PluginRegistries.Add(new AppConfig.PluginRegistryConfig { Url = zipPath });
        var service = new PluginDiscoveryService(Path.Combine(userData, "plugins"), [], userData);

        var initial = service.DiscoverAll(config, workspace, botPath);
        Assert.Equal("mode", Assert.Single(initial.Plugins.Single(p => p.Manifest.Id == "settings-demo").Manifest.Settings!.Fields).Key);
        Assert.Contains(initial.Plugins, p => p.Manifest.Id == "market-plugin");
        Assert.Equal("Zip V1", initial.Plugins.Single(p => p.Manifest.Id == "zip-plugin").Manifest.DisplayName);

        File.WriteAllText(settingsPath, """{"fields":[{"key":"mode","type":"text"},{"key":"level","type":"number"}]}""");
        var afterSettings = service.DiscoverAll(config, workspace, botPath);
        Assert.NotSame(initial, afterSettings);
        Assert.Equal(2, afterSettings.Plugins.Single(p => p.Manifest.Id == "settings-demo").Manifest.Settings!.Fields.Count);

        File.WriteAllText(
            Path.Combine(marketplaceRoot, ".craft", "plugins", "marketplace.json"),
            """{"name":"test-registry","plugins":[]}""");
        var afterMarketplace = service.DiscoverAll(config, workspace, botPath);
        Assert.NotSame(afterSettings, afterMarketplace);
        Assert.DoesNotContain(afterMarketplace.Plugins, p => p.Manifest.Id == "market-plugin");

        WriteSkillOnlyPlugin(Path.Combine(zipSource, "plugins", "zip-plugin"), id: "zip-plugin", displayName: "Zip V2 Updated");
        File.Delete(zipPath);
        ZipFile.CreateFromDirectory(zipSource, zipPath);
        File.SetLastWriteTimeUtc(zipPath, DateTime.UtcNow.AddSeconds(5));
        var afterZip = service.DiscoverAll(config, workspace, botPath);
        Assert.NotSame(afterMarketplace, afterZip);
        Assert.Equal("Zip V2 Updated", afterZip.Plugins.Single(p => p.Manifest.Id == "zip-plugin").Manifest.DisplayName);
    }

    [Fact]
    public void DiscoverAll_TreatsInvalidDesktopOutputAsCacheMissInsteadOfThrowing()
    {
        var root = NewTempDir();
        var workspace = Path.Combine(root, "workspace");
        var botPath = Path.Combine(workspace, ".craft");
        var pluginRoot = Path.Combine(botPath, "plugins", "desktop-demo");
        var distDir = Path.Combine(pluginRoot, "desktop", "dist");
        Directory.CreateDirectory(distDir);
        File.WriteAllText(Path.Combine(distDir, "index.mjs"), "export default {}");
        WriteInterfaceOnlyPlugin(
            pluginRoot,
            id: "desktop-demo",
            extra: ",\n  \"desktop\": { \"entry\": \"./desktop/dist/index.mjs\" }");
        var config = new AppConfig();
        var service = new PluginDiscoveryService(builtInPluginSourceRoots: []);

        var first = service.DiscoverAll(config, workspace, botPath);
        Assert.NotNull(Assert.Single(first.Plugins).Manifest.Desktop);

        var outside = Path.Combine(root, "outside");
        Directory.CreateDirectory(outside);
        File.WriteAllText(Path.Combine(outside, "leak.js"), "export {}");
        try
        {
            Directory.CreateSymbolicLink(Path.Combine(distDir, "escape"), outside);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            return;
        }

        var second = service.DiscoverAll(config, workspace, botPath);
        Assert.Contains(second.Diagnostics, d => d.Code == "InvalidPluginDesktopContent");
    }
}
