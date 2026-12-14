using System.Text.Json;
using DotCraft.Configuration;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class McpImportHistoryTests
{
    [Theory]
    [InlineData("mcp/upsert")]
    [InlineData("mcp/remove")]
    public async Task History_ReportsKnownFailuresOnlyWhileImportedServerIsEnabled(string method)
    {
        var root = Directory.CreateTempSubdirectory("mcp-history-");
        var workspace = root.CreateSubdirectory("workspace").FullName;
        var userData = root.CreateSubdirectory("user").FullName;
        var config = Path.Combine(workspace, ".craft", "config.json");
        var imports = Directory.CreateDirectory(Path.Combine(workspace, ".craft", "imports"));
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var ct = deadline.Token;
        try
        {
            const string command = "missing-board-mcp-fixture";
            var defaults = AppConfigTestFactory.CreateOpenAI();
            await File.WriteAllTextAsync(config, JsonSerializer.Serialize(new
            {
                defaults.ProviderId, defaults.ProviderPreferences, defaults.Providers,
                Plugins = new { DisableDefaultPluginRegistry = true },
                McpServers = new { board = new { Command = command } }
            }), ct);
            var outcome = new { category = "mcp", title = "board", source = "fixture", sourceId = "board", targetPath = config, status = "imported" };
            var batch = new
            {
                importId = "batch", trigger = "manual", startedAt = DateTimeOffset.UtcNow,
                completedAt = DateTimeOffset.UtcNow, outcomes = new[] { outcome }
            };
            await File.WriteAllTextAsync(Path.Combine(imports.FullName, "history.json"),
                JsonSerializer.Serialize(new { imports = new[] { batch } }), ct);
            await using var server = await RunningWebSocketAppServer.StartAsync(workspace, userData, ct);
            using var before = await server.Wire.SendRequestAsync("import/history/list", new { }, ct: ct);
            var history = before.RootElement.GetProperty("result");
            Assert.Single(history.GetProperty("imports").EnumerateArray());
            Assert.Empty(history.GetProperty("attention").EnumerateArray());

            using var created = await server.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "dotcraft-desktop", userId = "local", workspacePath = workspace }
            }, ct: ct);
            Assert.False(created.RootElement.TryGetProperty("error", out var error), error.ToString());
            using var starting = await server.Wire.WaitForNotificationAsync("mcpServer/startupStatus/updated", TimeSpan.FromSeconds(5), ct);
            using var failed = await server.Wire.WaitForNotificationAsync("mcpServer/startupStatus/updated", TimeSpan.FromSeconds(5), ct);
            Assert.NotNull(failed);
            Assert.Equal("failed", failed.RootElement.GetProperty("params").GetProperty("status").GetString());

            using var after = await server.Wire.SendRequestAsync("import/history/list", new { }, ct: ct);
            var attention = Assert.Single(after.RootElement.GetProperty("result").GetProperty("attention").EnumerateArray());
            Assert.Equal("board", attention.GetProperty("title").GetString());

            object change = method == "mcp/remove"
                ? new { scope = "workspace", name = "board" }
                : new
                {
                    scope = "workspace",
                    server = new { name = "board", transport = "stdio", command, enabled = false }
                };
            using var changed = await server.Wire.SendRequestAsync(method, change, ct: ct);
            Assert.False(changed.RootElement.TryGetProperty("error", out error), error.ToString());
            using var updated = await server.Wire.SendRequestAsync("import/history/list", new { }, ct: ct);
            Assert.Empty(updated.RootElement.GetProperty("result").GetProperty("attention").EnumerateArray());
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }
}
