using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Configuration;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerPluginManagementTests
{
    [Fact]
    public async Task PluginConfig_GetsDefaultsRejectsInvalidValuesAndWritesRequestedScope()
    {
        WriteConfigurablePluginFixture("config-sample");
        using var harness = CreateHarness();
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigGet,
            new { id = "config-sample" }));
        using (var response = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(response);
            var result = response.RootElement.GetProperty("result");
            Assert.Equal("comfortable", result.GetProperty("value").GetProperty("density").GetString());
            Assert.Empty(result.GetProperty("personal").EnumerateObject());
            Assert.Empty(result.GetProperty("workspace").EnumerateObject());
            Assert.Equal(2, result.GetProperty("writableScopes").GetArrayLength());
            var field = Assert.Single(result.GetProperty("schema").GetProperty("fields").EnumerateArray());
            Assert.Equal("select", field.GetProperty("type").GetString());
            Assert.Equal("Density", field.GetProperty("title").GetString());
            Assert.Equal("Spacing between rows.", field.GetProperty("description").GetString());
        }

        await harness.ExecuteRequestAsync(MutateDensity(harness, "unknown"));
        using (var rejected = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsErrorResponse(rejected, AppServerErrors.PluginConfigurationErrorCode);
            Assert.Equal(
                DotCraft.Plugins.PluginConfigStore.MutationInvalid,
                rejected.RootElement.GetProperty("error").GetProperty("data").GetProperty("code").GetString());
        }
        Assert.False(File.Exists(Path.Combine(_workspaceCraftPath, "plugin-config.json")));

        var changes = new List<AppConfigChangedEventArgs>();
        harness.Monitor.Changed += OnChanged;
        try
        {
            await harness.ExecuteRequestAsync(MutateDensity(harness, "compact"));

            using var response = await harness.Transport.ReadNextSentAsync();
            AppServerTestHarness.AssertIsSuccessResponse(response);
            var result = response.RootElement.GetProperty("result");
            Assert.Equal("compact", result.GetProperty("workspace").GetProperty("density").GetString());
            Assert.Equal("compact", result.GetProperty("value").GetProperty("density").GetString());
            var change = Assert.Single(changes);
            Assert.Equal(DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigMutate, change.Source);
            Assert.Equal([ConfigChangeRegions.PluginConfiguration], change.Regions);
            using var document = JsonDocument.Parse(File.ReadAllText(
                Path.Combine(_workspaceCraftPath, "plugin-config.json")));
            Assert.Equal(
                "compact",
                document.RootElement.GetProperty("config-sample").GetProperty("density").GetString());
        }
        finally
        {
            harness.Monitor.Changed -= OnChanged;
        }

        void OnChanged(object? sender, AppConfigChangedEventArgs args) => changes.Add(args);
    }

    private static DotCraft.AppServer.AppServerIncomingMessage MutateDensity(AppServerTestHarness harness, string value) =>
        harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigMutate,
            new
            {
                id = "config-sample",
                scope = "workspace",
                operations = new[] { new { op = "set", key = "density", value } }
            });

    [Fact]
    public async Task InvalidNamespace_IsAStableErrorAndDoesNotDisablePluginList()
    {
        WriteConfigurablePluginFixture("config-sample");
        File.WriteAllText(
            Path.Combine(_workspaceCraftPath, "plugin-config.json"),
            """{"config-sample":{"unknown":true}}""");
        using var harness = CreateHarness();
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigGet,
            new { id = "config-sample" }));
        using var getResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsErrorResponse(getResponse, AppServerErrors.PluginConfigurationErrorCode);
        Assert.Equal(
            DotCraft.Plugins.PluginConfigStore.NamespaceInvalid,
            getResponse.RootElement.GetProperty("error").GetProperty("data").GetProperty("code").GetString());

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginList,
            new { includeDisabled = true }));
        using var listResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(listResponse);
        Assert.Single(
            listResponse.RootElement.GetProperty("result").GetProperty("diagnostics").EnumerateArray(),
            diagnostic => diagnostic.GetProperty("code").GetString() == DotCraft.Plugins.PluginConfigStore.NamespaceInvalid
                          && diagnostic.GetProperty("pluginId").GetString() == "config-sample");
    }

    [Fact]
    public async Task PluginConfig_MutatingSettingsRefreshesDynamicMcpServer()
    {
        var root = Path.Combine(_workspaceCraftPath, "plugins", "dynamic-mcp");
        Directory.CreateDirectory(Path.Combine(root, ".craft-plugin"));
        File.WriteAllText(
            Path.Combine(root, "settings.schema.json"),
            """
            {
              "fields": [
                { "key": "serverUrl", "type": "text", "defaultValue": "" },
                { "key": "token", "type": "text", "defaultValue": "" }
              ]
            }
            """);
        File.WriteAllText(
            Path.Combine(root, ".craft-plugin", "plugin.json"),
            """
            {
              "schemaVersion": 1,
              "id": "dynamic-mcp",
              "displayName": "Dynamic MCP",
              "capabilities": ["mcp"],
              "settings": "./settings.schema.json",
              "mcpServers": "./.mcp.json"
            }
            """);
        File.WriteAllText(
            Path.Combine(root, ".mcp.json"),
            """
            {
              "mcpServers": {
                "remote": {
                  "transport": "http",
                  "url": "${user_config.serverUrl}/api/mcp",
                  "headers": {
                    "Authorization": "Bearer ${user_config.token}"
                  }
                }
              }
            }
            """);

        await using var mcpClientManager = new DotCraft.Mcp.McpClientManager();
        using var harness = CreateHarness(mcpClientManager: mcpClientManager);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.McpList,
            new { }));
        using (var initialMcp = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(initialMcp);
            Assert.Empty(initialMcp.RootElement.GetProperty("result").GetProperty("servers").EnumerateArray());
        }

        long initialRevision;
        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginList,
            new { includeDisabled = true }));
        using (var initialPlugins = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(initialPlugins);
            var result = initialPlugins.RootElement.GetProperty("result");
            initialRevision = result.GetProperty("snapshotRevision").GetInt64();
            var plugin = result.GetProperty("plugins").EnumerateArray()
                .Single(entry => entry.GetProperty("id").GetString() == "dynamic-mcp");
            var summary = Assert.Single(plugin.GetProperty("mcpServers").EnumerateArray());
            Assert.False(summary.GetProperty("active").GetBoolean());
        }

        long activatedRevision;
        var changes = new List<AppConfigChangedEventArgs>();
        harness.Monitor.Changed += OnChanged;
        try
        {
            await harness.ExecuteRequestAsync(harness.BuildRequest(
                DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigMutate,
                new
                {
                    id = "dynamic-mcp",
                    scope = "personal",
                    operations = new object[]
                    {
                        new { op = "set", key = "serverUrl", value = "https://mcp.example.test" },
                        new { op = "set", key = "token", value = "secret-token" }
                    }
                }));
            using (var mutateResponse = await harness.Transport.ReadNextSentAsync())
            {
                AppServerTestHarness.AssertIsSuccessResponse(mutateResponse);
            }
            using (var snapshotNotification = await harness.Transport.ReadNextSentAsync())
            {
                Assert.Equal(
                    DotCraft.Protocol.AppServer.AppServerMethodNames.PluginSnapshotUpdated,
                    snapshotNotification.RootElement.GetProperty("method").GetString());
                var parameters = snapshotNotification.RootElement.GetProperty("params");
                activatedRevision = parameters.GetProperty("snapshotRevision").GetInt64();
                Assert.True(activatedRevision > initialRevision);
                Assert.Equal(
                    "dynamic-mcp",
                    Assert.Single(parameters.GetProperty("pluginIds").EnumerateArray()).GetString());
            }

            var change = Assert.Single(changes);
            Assert.Contains(ConfigChangeRegions.PluginConfiguration, change.Regions);
            Assert.Contains(ConfigChangeRegions.Mcp, change.Regions);
        }
        finally
        {
            harness.Monitor.Changed -= OnChanged;
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.McpList,
            new { }));
        using (var configuredMcp = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(configuredMcp);
            var server = Assert.Single(configuredMcp.RootElement.GetProperty("result").GetProperty("servers").EnumerateArray());
            Assert.Equal("dynamic-mcp:remote", server.GetProperty("name").GetString());
            Assert.Equal("https://mcp.example.test/api/mcp", server.GetProperty("url").GetString());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginList,
            new { includeDisabled = true }));
        using (var activePlugins = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(activePlugins);
            var result = activePlugins.RootElement.GetProperty("result");
            Assert.Equal(activatedRevision, result.GetProperty("snapshotRevision").GetInt64());
            var plugin = result.GetProperty("plugins").EnumerateArray()
                .Single(entry => entry.GetProperty("id").GetString() == "dynamic-mcp");
            var summary = Assert.Single(plugin.GetProperty("mcpServers").EnumerateArray());
            Assert.True(summary.GetProperty("active").GetBoolean());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.PluginConfigMutate,
            new
            {
                id = "dynamic-mcp",
                scope = "personal",
                operations = new object[] { new { op = "set", key = "token", value = "" } }
            }));
        using (var clearResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(clearResponse);
        }
        using (var clearedNotification = await harness.Transport.ReadNextSentAsync())
        {
            Assert.Equal(
                DotCraft.Protocol.AppServer.AppServerMethodNames.PluginSnapshotUpdated,
                clearedNotification.RootElement.GetProperty("method").GetString());
            var parameters = clearedNotification.RootElement.GetProperty("params");
            Assert.True(parameters.GetProperty("snapshotRevision").GetInt64() > activatedRevision);
            Assert.Equal(
                "dynamic-mcp",
                Assert.Single(parameters.GetProperty("pluginIds").EnumerateArray()).GetString());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.McpList,
            new { }));
        using (var clearedMcp = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(clearedMcp);
            Assert.Empty(clearedMcp.RootElement.GetProperty("result").GetProperty("servers").EnumerateArray());
        }

        void OnChanged(object? sender, AppConfigChangedEventArgs args) => changes.Add(args);
    }

    private void WriteConfigurablePluginFixture(string id)
    {
        var root = Path.Combine(_workspaceCraftPath, "plugins", id);
        Directory.CreateDirectory(Path.Combine(root, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(root, "skills"));
        File.WriteAllText(
            Path.Combine(root, "settings.schema.json"),
            """
            {
              "fields": [
                {
                  "key": "density",
                  "type": "select",
                  "title": "Density",
                  "description": "Spacing between rows.",
                  "defaultValue": "comfortable",
                  "options": ["compact", "comfortable"]
                }
              ]
            }
            """);
        File.WriteAllText(
            Path.Combine(root, ".craft-plugin", "plugin.json"),
            $$"""
            {
              "schemaVersion": 1,
              "id": "{{id}}",
              "displayName": "Configuration Sample",
              "skills": "./skills",
              "settings": "./settings.schema.json"
            }
            """);
    }
}
