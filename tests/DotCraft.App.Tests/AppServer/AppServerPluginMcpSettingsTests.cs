using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class AppServerPluginMcpSettingsTests
{
    [Fact]
    public async Task PersonalSettingsRefreshPeerMcpOnActivationRotationAndRemoval()
    {
        var root = Directory.CreateTempSubdirectory("plugin-mcp-");
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        try
        {
            var user = root.CreateSubdirectory("user");
            var plugin = user.CreateSubdirectory("plugins/connector");
            var manifest = plugin.CreateSubdirectory(".craft-plugin");
            File.WriteAllText(Path.Combine(manifest.FullName, "plugin.json"), """
                {
                  "schemaVersion": 1, "id": "connector", "displayName": "Connector",
                  "capabilities": ["mcp"], "settings": "./settings.schema.json",
                  "mcpServers": "./.mcp.json"
                }
                """);
            File.WriteAllText(Path.Combine(plugin.FullName, ".mcp.json"), """
                {"mcpServers":{"remote":{"transport":"http","url":"${user_config.url}"}}}
                """);
            File.WriteAllText(Path.Combine(plugin.FullName, "settings.schema.json"), """
                {"fields":[{"key":"url","type":"text","defaultValue":""}]}
                """);
            File.WriteAllText(Path.Combine(user.FullName, "config.json"), """
                { "Plugins": { "DisableDefaultPluginRegistry": true } }
                """);

            await using var peer = await RunningWebSocketAppServer.StartAsync(root.CreateSubdirectory("peer").FullName, user.FullName, ct);
            await using var writer = await RunningWebSocketAppServer.StartAsync(root.CreateSubdirectory("writer").FullName, user.FullName, ct);

            Assert.Null(await ReadUrlAsync(peer));
            await SetUrlAsync("personal", "https://first.example.test/mcp");
            Assert.Equal("https://first.example.test/mcp", await ReadUrlAsync(peer));
            await SetUrlAsync("personal", "https://second.example.test/mcp");
            Assert.Equal("https://second.example.test/mcp", await ReadUrlAsync(peer));
            await SetUrlAsync("workspace", "https://local.example.test/mcp");
            Assert.Equal("https://second.example.test/mcp", await ReadUrlAsync(peer));
            await SetUrlAsync("personal", "");
            Assert.Null(await ReadUrlAsync(peer));
            Assert.Equal("https://local.example.test/mcp", await ReadUrlAsync(writer));

            async Task SetUrlAsync(string scope, string value)
            {
                using var response = await writer.Wire.SendRequestAsync("plugin/config/mutate", new
                {
                    id = "connector", scope, operations = new[] { new { op = "set", key = "url", value } }
                }, ct: ct);
                Assert.True(response.RootElement.TryGetProperty("result", out _), response.RootElement.ToString());
            }

            async Task<string?> ReadUrlAsync(RunningWebSocketAppServer server)
            {
                using var response = await server.Wire.SendRequestAsync("mcp/list", new { }, ct: ct);
                return response.RootElement.GetProperty("result").GetProperty("servers").EnumerateArray()
                    .Where(entry => entry.GetProperty("name").GetString() == "connector:remote")
                    .Select(entry => entry.GetProperty("url").GetString()).SingleOrDefault();
            }
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }
}
