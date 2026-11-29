using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Skills;
using Xunit;

namespace DotCraft.Core.Tests.Plugins;

public sealed class ForeignPluginManifestTests : IDisposable
{
    private const string AgentSchema = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-foreign-plugin-" + Guid.NewGuid().ToString("N"));

    [Theory]
    [InlineData(".codex-plugin")]
    [InlineData(".claude-plugin")]
    [InlineData(".cursor-plugin")]
    public void Discovery_LoadsEachForeignManifestLocation(string directory)
    {
        var pluginRoot = Path.Combine(PluginsRoot, "demo");
        WriteJson(Path.Combine(pluginRoot, directory, "plugin.json"), """{ "name": "demo" }""");
        WriteSkill(pluginRoot, "skills", "alpha");

        var plugin = Assert.Single(Discover().Plugins);

        Assert.Equal("demo", plugin.Manifest.Id);
        Assert.Equal(PluginManifestFormat.Folder, plugin.Manifest.Format);
        Assert.Equal("alpha", Path.GetFileName(Assert.Single(plugin.Manifest.SkillDirectories())));
    }

    [Fact]
    public void Lookup_PrefersCraftManifestThenFollowsTheDocumentedOrder()
    {
        var root = Path.Combine(_root, "both");
        WriteJson(Path.Combine(root, ".craft-plugin", "plugin.json"), """
            { "schemaVersion": 1, "id": "craft-id", "displayName": "Craft", "skills": "./skills/" }
            """);
        WriteJson(Path.Combine(root, ".codex-plugin", "plugin.json"), """{ "name": "first-id" }""");
        WriteJson(Path.Combine(root, "plugin.json"), $$"""{ "$schema": "{{AgentSchema}}", "name": "agent-id" }""");
        WriteSkill(root, "skills", "alpha");

        var craft = PluginManifestParser.Load(root).Manifest!;
        Assert.Equal(PluginManifestFormat.DotCraft, craft.Format);
        Assert.Equal("craft-id", craft.Id);

        File.Delete(Path.Combine(root, ".craft-plugin", "plugin.json"));
        Assert.Equal(PluginManifestFormat.AgentPlugins, PluginManifestParser.Load(root).Manifest!.Format);

        File.Delete(Path.Combine(root, "plugin.json"));
        WriteJson(Path.Combine(root, ".cursor-plugin", "plugin.json"), """{ "name": "third-id" }""");
        WriteJson(Path.Combine(root, ".claude-plugin", "plugin.json"), """{ "name": "second-id" }""");
        Assert.Equal("first-id", PluginManifestParser.Load(root).Manifest!.Id);

        Directory.Delete(Path.Combine(root, ".codex-plugin"), recursive: true);
        Assert.Equal("second-id", PluginManifestParser.Load(root).Manifest!.Id);
    }

    [Fact]
    public void DuplicateProperties_FailOnlyThatManifestAndMcpConfig()
    {
        var root = Path.Combine(_root, "duplicate");
        WriteJson(Path.Combine(root, ".codex-plugin", "plugin.json"), """{ "name": "first-id", "name": "second-id" }""");
        var manifestParse = PluginManifestParser.Load(root);
        Assert.Null(manifestParse.Manifest);
        Assert.Contains(manifestParse.Diagnostics, diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error);

        var withMcp = Path.Combine(_root, "duplicate-mcp");
        WriteJson(Path.Combine(withMcp, ".codex-plugin", "plugin.json"), """{ "name": "third-id" }""");
        WriteJson(Path.Combine(withMcp, ".mcp.json"), """{ "mcpServers": {}, "mcpServers": {} }""");
        var manifest = PluginManifestParser.Load(withMcp).Manifest!;
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Empty(PluginMcpDialect.Read(manifest, diagnostics));
        Assert.Contains(diagnostics, diagnostic => diagnostic.Code == "InvalidPluginMcpConfig");
    }

    [Fact]
    public void RootPluginJson_IsAManifestOnlyWithAnAgentPluginsSchema()
    {
        var unrelated = Path.Combine(_root, "unrelated");
        WriteJson(Path.Combine(unrelated, "plugin.json"), """{ "name": "npm-package" }""");
        WriteSkill(unrelated, "skills", "alpha");
        Assert.False(PluginManifestParser.IsValidPluginRoot(unrelated));

        WriteJson(Path.Combine(unrelated, ".codex-plugin", "plugin.json"), """{ "name": "first-id" }""");
        Assert.Equal(PluginManifestFormat.Folder, PluginManifestParser.Load(unrelated).Manifest!.Format);

        var future = Path.Combine(_root, "future");
        WriteJson(Path.Combine(future, "plugin.json"), """
            { "$schema": "https://agent-plugins.org/schemas/2.0.0/plugin.schema.json", "name": "future" }
            """);
        WriteJson(Path.Combine(future, ".codex-plugin", "plugin.json"), """{ "name": "future" }""");
        WriteSkill(future, "skills", "alpha");

        var result = PluginManifestParser.Load(future);

        Assert.Null(result.Manifest);
        Assert.Contains(result.Diagnostics, d => d.Code == "UnsupportedPluginManifestVersion");
    }

    [Fact]
    public void FolderManifest_MapsNameInterfaceAndSkillsList()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "folder-name");
        WriteJson(Path.Combine(pluginRoot, ".codex-plugin", "plugin.json"), """
            {
              "name": "",
              "version": "1.2.3",
              "description": "Two skill folders.",
              "keywords": ["x"],
              "skills": ["./core/", "./extra"],
              "interface": {
                "displayName": "Folder Plugin",
                "websiteURL": "https://example.test/",
                "defaultPrompt": ["First prompt", "Second prompt"],
                "brandColor": "#000000",
                "screenshots": []
              }
            }
            """);
        WriteSkill(pluginRoot, "core", "alpha");
        WriteSkill(pluginRoot, "extra", "beta");
        WriteSkill(pluginRoot, "skills", "ignored");

        var discovery = Discover();
        var manifest = Assert.Single(discovery.Plugins).Manifest;

        Assert.Equal("folder-name", manifest.Id);
        Assert.Equal("Folder Plugin", manifest.DisplayName);
        Assert.Equal("1.2.3", manifest.Version);
        Assert.Equal("First prompt", manifest.Interface?.DefaultPrompt);
        Assert.Equal("https://example.test/", manifest.Interface?.WebsiteUrl);
        Assert.Equal(["alpha", "beta"], manifest.SkillDirectories().Select(Path.GetFileName).Order());
        Assert.DoesNotContain(discovery.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
    }

    [Fact]
    public void UnsupportedContributions_AreReportedAndAnAppsOnlyPluginDoesNotLoad()
    {
        var mixed = Path.Combine(PluginsRoot, "mixed");
        WriteJson(Path.Combine(mixed, ".codex-plugin", "plugin.json"), """
            { "name": "mixed", "apps": "./.app.json", "agents": ["./agents/a.md"], "skills": "./skills/" }
            """);
        WriteSkill(mixed, "skills", "alpha");
        var appsOnly = Path.Combine(PluginsRoot, "apps-only");
        WriteJson(Path.Combine(appsOnly, ".codex-plugin", "plugin.json"), """
            { "name": "apps-only", "apps": "./.app.json", "interface": { "displayName": "Apps Only" } }
            """);

        var discovery = Discover();

        Assert.Equal("mixed", Assert.Single(discovery.Plugins).Manifest.Id);
        var reported = discovery.Diagnostics
            .Where(d => d.Code == "UnsupportedPluginContribution")
            .Select(d => (d.PluginId, Field: d.Parameters["field"].GetString()))
            .ToArray();
        Assert.Contains(("mixed", "apps"), reported);
        Assert.Contains(("mixed", "agents"), reported);
        Assert.Contains(("apps-only", "apps"), reported);
        Assert.Contains(discovery.Diagnostics, d => d.Code == "MissingPluginCapabilities" && d.PluginId == "apps-only");
        Assert.DoesNotContain(discovery.Diagnostics, d => d.Code == "MissingPluginCapabilities" && d.PluginId == "mixed");
    }

    [Fact]
    public void AgentPluginsManifest_UsesConventionalContentAndItsExtension()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "portable");
        WriteJson(Path.Combine(pluginRoot, "plugin.json"), $$"""
            {
              "$schema": "{{AgentSchema}}",
              "name": "portable",
              "version": "0.1.0",
              "author": { "name": "Someone" },
              "extensions": {
                "com.openai": {
                  "apps": "./.app.json",
                  "interface": { "displayName": "Portable", "defaultPrompt": ["Go"] },
                  "hooks": { "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "echo stop" }] }] } }
                },
                "com.example": { "anything": true }
              }
            }
            """);
        WriteSkill(pluginRoot, "skills", "alpha");
        WriteJson(Path.Combine(pluginRoot, "mcp.json"), """
            {
              "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
              "mcpServers": {
                "local": { "type": "stdio", "command": "node", "args": ["${PLUGIN_ROOT}/server.js"], "cwd": "./bin" },
                "remote": { "type": "streamable-http", "url": "https://example.test/mcp", "headers": { "X-Key": "v" } },
                "legacy": { "type": "sse", "url": "https://example.test/sse" },
                "bundled": { "type": "stdio", "command": "./bin/server" },
                "escaping": { "type": "stdio", "command": "./../outside" }
              }
            }
            """);

        var discovery = Discover();
        var plugin = Assert.Single(discovery.Plugins);
        var diagnostics = new List<PluginDiagnostic>();
        var servers = PluginMcpServerLoader.LoadPluginServers(plugin, diagnostics, Path.Combine(_root, "data"));

        Assert.Equal(PluginManifestFormat.AgentPlugins, plugin.Manifest.Format);
        Assert.Equal("Portable", plugin.Manifest.DisplayName);
        Assert.Equal("Go", plugin.Manifest.Interface?.DefaultPrompt);
        Assert.True(plugin.Manifest.Hooks?.HasAny);
        Assert.Single(plugin.Manifest.SkillDirectories());
        Assert.Contains(discovery.Diagnostics, d => d.Code == "UnsupportedPluginContribution" && d.Parameters["field"].GetString() == "apps");
        Assert.Equal(["portable:bundled", "portable:local", "portable:remote"], servers.Select(s => s.Name).Order());
        var bundled = servers.Single(s => s.Name == "portable:bundled");
        Assert.Equal(Path.Combine(plugin.Manifest.RootPath, "bin", "server"), Path.GetFullPath(bundled.Command));
        Assert.Equal(plugin.Manifest.RootPath, bundled.Cwd);
        Assert.Contains(diagnostics, d => d.Code == "InvalidPluginMcpServer" && d.Parameters["server"].GetString() == "escaping");
        var local = servers.Single(s => s.Name == "portable:local");
        Assert.Equal(Path.Combine(plugin.Manifest.RootPath, "bin"), local.Cwd);
        Assert.Equal(plugin.Manifest.RootPath + "/server.js", Assert.Single(local.Arguments));
        Assert.Equal("v", servers.Single(s => s.Name == "portable:remote").Headers["X-Key"]);
        Assert.Contains(diagnostics, d => d.Code == "InvalidPluginMcpServer" && d.Parameters["server"].GetString() == "legacy");
    }

    [Fact]
    public void LocalInstall_AcceptsFolderManifestOnlyPluginAndItsSkillsLoad()
    {
        var source = Path.Combine(_root, "source", "foreign-demo");
        WriteJson(Path.Combine(source, ".codex-plugin", "plugin.json"), """{ "name": "foreign-demo", "skills": "./skills/" }""");
        WriteSkill(source, "skills", "alpha");

        var result = new LocalPluginInstaller(PluginsRoot).Install(source);

        Assert.Equal("foreign-demo", result.PluginId);
        Assert.DoesNotContain(result.Diagnostics, d => d.Severity == PluginDiagnosticSeverity.Error);
        var loader = new SkillsLoader(BotPath);
        PluginRuntimeConfigurator.ConfigureSkillsLoader(loader, new AppConfig(), Workspace, BotPath);
        var skill = Assert.Single(loader.ListSkills(), s => s.Name == "alpha");
        Assert.Equal("plugin", skill.Source);
        Assert.Equal("foreign-demo", skill.PluginId);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    private string Workspace => Path.Combine(_root, "workspace");

    private string BotPath => Path.Combine(Workspace, ".craft");

    private string PluginsRoot => Path.Combine(BotPath, "plugins");

    private PluginDiscoveryResult Discover() =>
        new PluginDiscoveryService().Discover(new AppConfig(), Workspace, BotPath);

    internal static void WriteJson(string path, string json)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, json);
    }

    internal static void WriteSkill(string pluginRoot, string folder, string name) =>
        WriteJson(Path.Combine(pluginRoot, folder, name, "SKILL.md"), $"---\nname: {name}\ndescription: {name} skill.\n---\n\nBody.\n");
}
