using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Mcp;
using DotCraft.Plugins;
using DotCraft.Workspaces;
using Xunit;
using static DotCraft.Core.Tests.Plugins.ForeignPluginManifestTests;

namespace DotCraft.Core.Tests.Plugins;

public sealed class ForeignPluginRuntimeTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-foreign-runtime-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void ForeignMcpDeclarations_MapOntoDotCraftFieldsAndRejectOnlyTheFailClosedServer()
    {
        var plugin = WriteForeignPlugin("mapped", """
            {
              "mcpServers": {
                "local": {
                  "command": "${CLAUDE_PLUGIN_ROOT}/bin/server",
                  "args": ["--data", "${CLAUDE_PLUGIN_DATA}"],
                  "env": { "MODE": "fast", "CLAUDE_PLUGIN_ROOT": "spoofed" },
                  "env_vars": ["HOME", { "name": "TOKEN", "source": "local" }],
                  "cwd": "./bin",
                  "startup_timeout_ms": 2500,
                  "tool_timeout_sec": 30,
                  "default_tools_approval_mode": "writes",
                  "tools": { "delete": { "approval_mode": "prompt", "output_token_limit": 100 } },
                  "enabled_tools": ["read", "delete"],
                  "disabled_tools": ["delete"],
                  "omit_tools_from": ["code_mode"]
                },
                "remote": {
                  "type": "streamable_http",
                  "url": "https://example.test/mcp",
                  "headers": { "X-Team": "a" },
                  "env_http_headers": { "X-Key": "KEY_VAR" },
                  "bearer_token_env_var": "GITHUB_TOKEN",
                  "oauth": { "clientId": "cid", "callbackPort": 4321, "client_secret": "s" },
                  "scopes": ["repo"]
                },
                "off": { "command": "node", "enabled": false, "bearer_token": "ignored-when-off" },
                "inline-secret": { "type": "http", "url": "https://example.test", "bearer_token": "abc" },
                "auth-method": { "command": "node", "oauth": { "token_endpoint_auth_method": "private_key_jwt" } },
                "remote-env": { "command": "node", "env_vars": [{ "name": "X", "source": "remote" }] }
              }
            }
            """);
        var data = Path.Combine(_root, "data");
        var diagnostics = new List<PluginDiagnostic>();

        var servers = PluginMcpServerLoader.LoadPluginServers(plugin, diagnostics, data);

        Assert.Equal(["mapped:local", "mapped:remote"], servers.Select(s => s.Name).Order());
        var root = plugin.Manifest.RootPath;
        var local = servers.Single(s => s.Name == "mapped:local");
        Assert.Equal("stdio", local.NormalizedTransport);
        Assert.Equal(Path.GetFullPath(root + "/bin/server"), local.Command);
        Assert.Equal(["--data", data], local.Arguments);
        Assert.Equal(Path.Combine(root, "bin"), local.Cwd);
        Assert.Equal("fast", local.EnvironmentVariables["MODE"]);
        Assert.Equal(root, local.EnvironmentVariables["CLAUDE_PLUGIN_ROOT"]);
        Assert.Equal(data, local.EnvironmentVariables["CLAUDE_PLUGIN_DATA"]);
        Assert.Equal(root, local.EnvironmentVariables["PLUGIN_ROOT"]);
        Assert.Equal(["HOME", "TOKEN"], local.EnvVars);
        Assert.Equal(2.5, local.StartupTimeoutSec);
        Assert.Equal(30, local.ToolTimeoutSec);
        Assert.Equal(McpToolApprovalMode.Writes, local.ApprovalModeFor("read"));
        Assert.Equal(McpToolApprovalMode.Prompt, local.ApprovalModeFor("delete"));
        Assert.True(local.ContributesTool("read"));
        Assert.False(local.ContributesTool("delete"));
        Assert.False(local.ContributesTool("other"));

        var remote = servers.Single(s => s.Name == "mapped:remote");
        Assert.Equal("streamableHttp", remote.NormalizedTransport);
        Assert.Equal("a", remote.Headers["X-Team"]);
        Assert.Equal("KEY_VAR", remote.EnvHttpHeaders["X-Key"]);
        Assert.Equal("GITHUB_TOKEN", remote.BearerTokenEnvVar);
        Assert.Equal("cid", remote.OAuth?.ClientId);
        Assert.Equal("s", remote.OAuth?.ClientSecret);
        Assert.Equal(4321, remote.OAuth?.CallbackPort);
        Assert.Equal(["repo"], remote.OAuth?.Scopes);

        var rejected = diagnostics.Where(d => d.Code == "InvalidPluginMcpServer")
            .Select(d => d.Parameters["server"].GetString())
            .Order();
        Assert.Equal(["auth-method", "inline-secret", "remote-env"], rejected);
    }

    [Fact]
    public void InlineMcpServersInTheManifestLoad()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "inline");
        WriteJson(Path.Combine(pluginRoot, ".claude-plugin", "plugin.json"), """
            { "name": "inline", "mcpServers": { "binlog": { "type": "stdio", "command": "dotnet", "args": ["dnx"] } } }
            """);

        var plugin = Assert.Single(Discover().Plugins);
        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, []));

        Assert.Equal("inline:binlog", server.Name);
        Assert.Equal(["dnx"], server.Arguments);
    }

    [Fact]
    public void DotCraftManifest_LeavesForeignRootPlaceholdersLiteral()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "native");
        WriteJson(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), """
            { "schemaVersion": 1, "id": "native", "displayName": "Native" }
            """);
        WriteJson(Path.Combine(pluginRoot, ".mcp.json"), """
            { "mcpServers": { "s": { "command": "node", "arguments": ["${CLAUDE_PLUGIN_ROOT}"] } } }
            """);

        var plugin = Assert.Single(Discover().Plugins);
        var server = Assert.Single(PluginMcpServerLoader.LoadPluginServers(plugin, [], Path.Combine(_root, "data")));

        Assert.Equal(["${CLAUDE_PLUGIN_ROOT}"], server.Arguments);
        Assert.DoesNotContain("CLAUDE_PLUGIN_ROOT", server.EnvironmentVariables.Keys);
    }

    [Fact]
    public void ForeignHooks_SkipUnknownEventsAndRunAgainstTheInstalledRoot()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "foreign-hooks");
        WriteJson(Path.Combine(pluginRoot, ".claude-plugin", "plugin.json"), """{ "name": "foreign-hooks" }""");
        WriteJson(Path.Combine(pluginRoot, "hooks", "hooks.json"), """
            {
              "hooks": {
                "PreToolUse": [{ "hooks": [{ "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/scripts/check.sh ${CLAUDE_PLUGIN_DATA}" }] }],
                "preToolUse": [{ "hooks": [{ "type": "command", "command": "echo camel" }] }],
                "afterFileEdit": [{ "hooks": [{ "type": "command", "command": "echo unknown" }] }]
              }
            }
            """);
        var paths = new DotCraftPaths(Workspace, BotPath, Path.Combine(_root, "user-data"));
        var config = new AppConfig();

        var first = new HooksLoader(paths).Discover(config, Workspace);
        var hook = Assert.Single(first.Hooks);
        config.Hooks.State[hook.Key] = new HookStateConfig { TrustedHash = hook.CurrentHash };
        var result = new HooksLoader(paths).Discover(config, Workspace);

        var runtimeHook = Assert.Single(Assert.Single(result.RuntimeConfig.Hooks[nameof(HookEvent.PreToolUse)]).Hooks);
        var data = PluginDataPaths.Resolve(paths, "foreign-hooks");
        Assert.Equal(pluginRoot + "/scripts/check.sh " + data, runtimeHook.Command);
        Assert.Equal(pluginRoot, runtimeHook.EnvironmentVariables["CLAUDE_PLUGIN_ROOT"]);
        Assert.Equal(data, runtimeHook.EnvironmentVariables["CLAUDE_PLUGIN_DATA"]);
        Assert.Contains(result.Warnings, warning => warning.Contains("'preToolUse'", StringComparison.Ordinal));
        Assert.Contains(result.Warnings, warning => warning.Contains("'afterFileEdit'", StringComparison.Ordinal));
    }

    [Fact]
    public void ForeignInlineHooks_KeepTheExactEventAndSkipItsCamelCaseTwin()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "inline-hooks");
        WriteJson(Path.Combine(pluginRoot, ".codex-plugin", "plugin.json"), """
            {
              "name": "inline-hooks",
              "hooks": {
                "hooks": {
                  "PreToolUse": [{ "hooks": [{ "type": "command", "command": "echo exact" }] }],
                  "preToolUse": [{ "hooks": [{ "type": "command", "command": "echo camel" }] }]
                }
              }
            }
            """);
        var plugin = Assert.Single(Discover().Plugins);
        var diagnostics = new List<PluginDiagnostic>();

        var source = Assert.Single(PluginHookLoader.LoadPluginHooks(plugin, diagnostics));

        var group = Assert.Single(Assert.Single(source.Hooks.Hooks).Value);
        Assert.Equal("echo exact", Assert.Single(group.Hooks).Command);
        Assert.Contains(diagnostics, d => d.Code == "InvalidPluginHooks" && d.Parameters["event"].GetString() == "preToolUse");
    }

    [Fact]
    public void ForeignUserConfig_MapsToPluginSettingsAndExpandsMcpServers()
    {
        var pluginRoot = Path.Combine(PluginsRoot, "configurable");
        WriteJson(Path.Combine(pluginRoot, ".claude-plugin", "plugin.json"), """
            {
              "name": "configurable",
              "userConfig": {
                "server_url": { "type": "string", "title": "Server URL", "default": "https://mcp.example.test" },
                "workspace_dir": { "type": "directory", "title": "Workspace Directory" },
                "retries": { "type": "number", "default": 3, "min": 0, "max": 10 },
                "verbose": { "type": "boolean", "default": false }
              }
            }
            """);
        WriteJson(Path.Combine(pluginRoot, ".mcp.json"), """
            {
              "mcpServers": {
                "remote": {
                  "type": "http",
                  "url": "${user_config.server_url}/api/mcp",
                  "headers": {
                    "X-Workspace": "${user_config.workspace_dir}",
                    "X-Retries": "${user_config.retries}",
                    "X-Verbose": "${user_config.verbose}"
                  }
                }
              }
            }
            """);
        var paths = DotCraftPaths.Create(Workspace, BotPath, Path.Combine(_root, "user-data"));
        var config = new AppConfig { Plugins = { DisableDefaultPluginRegistry = true } };

        var manifest = Assert.Single(Discover().Plugins).Manifest;
        Assert.NotNull(manifest.Settings);
        Assert.Equal("text", manifest.Settings.Fields.Single(f => f.Key == "server_url").Type);
        Assert.Equal("number", manifest.Settings.Fields.Single(f => f.Key == "retries").Type);
        Assert.Equal("bool", manifest.Settings.Fields.Single(f => f.Key == "verbose").Type);

        var unconfigured = PluginMcpServerResolver.LoadEffectiveServers(config, paths, out var unconfiguredDiagnostics);
        Assert.Empty(unconfigured);
        Assert.DoesNotContain(unconfiguredDiagnostics, d => d.Severity != PluginDiagnosticSeverity.Info);

        new PluginConfigStore(paths).Mutate(manifest, "personal", [
            new PluginConfigMutation("set", "workspace_dir", JsonSerializer.SerializeToElement("/srv/project"))
        ]);

        var configured = PluginMcpServerResolver.LoadEffectiveServers(config, paths, out var configuredDiagnostics);
        Assert.DoesNotContain(configuredDiagnostics, d => d.Severity != PluginDiagnosticSeverity.Info);
        var server = Assert.Single(configured);
        Assert.Equal("configurable:remote", server.Name);
        Assert.Equal("https://mcp.example.test/api/mcp", server.Url);
        Assert.Equal("/srv/project", server.Headers["X-Workspace"]);
        Assert.Equal("3", server.Headers["X-Retries"]);
        Assert.Equal("false", server.Headers["X-Verbose"]);

        var sensitiveRoot = Path.Combine(_root, "sensitive-plugin");
        WriteJson(Path.Combine(sensitiveRoot, ".claude-plugin", "plugin.json"), """
            {
              "name": "sensitive-plugin",
              "userConfig": {
                "api_token": { "type": "string", "sensitive": true }
              }
            }
            """);
        WriteJson(Path.Combine(sensitiveRoot, ".mcp.json"), """
            { "mcpServers": { "remote": { "type": "http", "url": "https://mcp.example.test/api/mcp" } } }
            """);
        var sensitiveResult = PluginManifestParser.Load(sensitiveRoot);
        Assert.Null(sensitiveResult.Manifest);
        Assert.Contains(sensitiveResult.Diagnostics, d => d.Code == "UnsupportedPluginSettingsField");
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

    private DiscoveredPlugin WriteForeignPlugin(string name, string mcpJson)
    {
        var pluginRoot = Path.Combine(PluginsRoot, name);
        WriteJson(Path.Combine(pluginRoot, ".codex-plugin", "plugin.json"), $$"""{ "name": "{{name}}" }""");
        WriteJson(Path.Combine(pluginRoot, ".mcp.json"), mcpJson);
        return Assert.Single(Discover().Plugins);
    }
}
