using System.Diagnostics;
using System.IO.Pipes;
using System.Text.Json;
using DotCraft.McpTestServer;
using DotCraft.Plugins;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class AppServerSharedPluginInstallationTests
{
    private const string PluginId = "removal-fixture";

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Remove_StopsPeerMcpProcessFromExplicitInstallationRoot(bool useAlias)
    {
        var root = Path.Combine(Path.GetTempPath(), $"dotcraft-plugin-removal-{Guid.NewGuid():N}");
        var userData = Path.Combine(root, "user-data");
        var peerWorkspace = Path.Combine(root, "peer");
        var callerWorkspace = Path.Combine(root, "caller");
        var pluginRoot = Path.Combine(userData, "plugins", PluginId);
        var pipeName = $"dc-mcp-{Guid.NewGuid():N}";
        if (!OperatingSystem.IsWindows())
            pipeName = $"/tmp/{pipeName}";

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = deadline.Token;
        string? alias = null;
        try
        {
            WritePlugin(pluginRoot, pipeName);
            var peerPluginRoot = pluginRoot;
            if (useAlias)
            {
                peerPluginRoot = Path.Combine(root, "linked-installation");
                await CreateDirectoryAliasAsync(peerPluginRoot, pluginRoot, ct);
                alias = peerPluginRoot;
            }

            var peerConfig = WriteWorkspaceConfig(peerWorkspace, [], [peerPluginRoot]);
            var callerConfig = WriteWorkspaceConfig(callerWorkspace, [PluginId], []);
            await File.WriteAllTextAsync(Path.Combine(userData, "config.json"), "{}", ct);

            await using var readyPipe = new NamedPipeServerStream(
                pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
            var pipeReady = readyPipe.WaitForConnectionAsync(ct);
            await using var peer = await RunningWebSocketAppServer.StartAsync(peerWorkspace, userData, ct);
            using var declarations = await peer.Wire.SendRequestAsync("mcp/list", new { }, ct: ct);
            Assert.Contains(Result(declarations).GetProperty("servers").EnumerateArray(),
                server => server.GetProperty("name").GetString() == $"{PluginId}:state");
            Assert.False(pipeReady.IsCompleted);
            var creation = peer.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "dotcraft-desktop", userId = "local", workspacePath = peerWorkspace }
            }, ct: ct);
            await pipeReady;
            using var reader = new StreamReader(readyPipe);
            using var ready = JsonDocument.Parse(Assert.IsType<string>(await reader.ReadLineAsync(ct)));
            using var created = await creation;
            var threadId = Result(created).GetProperty("thread").GetProperty("id").GetString();
            using var starting = await peer.Wire.WaitForNotificationAsync("mcpServer/startupStatus/updated", TimeSpan.FromSeconds(5), ct);
            Assert.NotNull(starting);
            Assert.Equal("starting", starting.RootElement.GetProperty("params").GetProperty("status").GetString());
            using var terminal = await peer.Wire.WaitForNotificationAsync("mcpServer/startupStatus/updated", TimeSpan.FromSeconds(5), ct);
            Assert.NotNull(terminal);
            var startup = terminal.RootElement.GetProperty("params");
            Assert.Equal(threadId, startup.GetProperty("threadId").GetString());
            Assert.Equal("ready", startup.GetProperty("status").GetString());
            Assert.True(startup.GetProperty("durationMs").GetInt64() >= 0);
            Assert.Equal(".", Path.GetRelativePath(
                PluginInstallationPath.Normalize(pluginRoot),
                PluginInstallationPath.Normalize(ready.RootElement.GetProperty("cwd").GetString()!)));
            using var mcp = Process.GetProcessById(ready.RootElement.GetProperty("pid").GetInt32());

            using var peerView = await peer.Wire.SendRequestAsync("plugin/view", new { id = PluginId }, ct: ct);
            Assert.Equal("explicit", Result(peerView).GetProperty("plugin").GetProperty("source").GetString());

            await using var caller = await RunningWebSocketAppServer.StartAsync(callerWorkspace, userData, ct);
            using var view = await caller.Wire.SendRequestAsync("plugin/view", new { id = PluginId }, ct: ct);
            var installed = Result(view).GetProperty("plugin");
            Assert.False(installed.GetProperty("enabled").GetBoolean());
            Assert.False(mcp.HasExited);

            using var removal = await caller.Wire.SendRequestAsync(
                "plugin/remove", new { id = PluginId }, timeout: TimeSpan.FromSeconds(35), ct: ct);
            var removed = Result(removal);
            Assert.True(removed.GetProperty("outcome").GetString() == "applied", removed.GetRawText());
            Assert.False(Directory.Exists(pluginRoot));
            Assert.True(mcp.HasExited);
            Assert.True(peer.IsRunning);

            using var refreshed = await peer.Wire.WaitForNotificationAsync(
                "plugin/snapshot/updated", TimeSpan.FromSeconds(5), ct);
            Assert.NotNull(refreshed);
            Assert.Contains(refreshed.RootElement.GetProperty("params").GetProperty("pluginIds").EnumerateArray(),
                id => id.GetString() == PluginId);

            using var list = await peer.Wire.SendRequestAsync("mcpServerStatus/list", new { }, ct: ct);
            Assert.DoesNotContain(Result(list).GetProperty("data").EnumerateArray(),
                status => status.GetProperty("name").GetString() == $"{PluginId}:state");
            Assert.Equal(peerConfig, await File.ReadAllTextAsync(Path.Combine(peerWorkspace, ".craft", "config.json"), ct));
            Assert.Equal(callerConfig, await File.ReadAllTextAsync(Path.Combine(callerWorkspace, ".craft", "config.json"), ct));
        }
        finally
        {
            // Recursive deletion cannot remove a dangling Windows junction.
            if (OperatingSystem.IsWindows() && alias != null)
                Directory.Delete(alias);
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Update_StopsPeerThreadMcpAndPeerReconnectsToNewVersion()
    {
        var root = Path.Combine(Path.GetTempPath(), $"dotcraft-plugin-update-{Guid.NewGuid():N}");
        var userData = Path.Combine(root, "user-data");
        var marketplace = Path.Combine(root, "marketplace");
        var source = Path.Combine(marketplace, "plugins", PluginId);
        var peerWorkspace = Path.Combine(root, "peer");
        var callerWorkspace = Path.Combine(root, "caller");
        var pipePrefix = OperatingSystem.IsWindows() ? "" : "/tmp/";
        var oldPipe = $"{pipePrefix}dc-mcp-{Guid.NewGuid():N}";
        var newPipe = $"{pipePrefix}dc-mcp-{Guid.NewGuid():N}";

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = deadline.Token;
        try
        {
            WritePlugin(source, oldPipe);
            Directory.CreateDirectory(Path.Combine(marketplace, ".craft", "plugins"));
            await File.WriteAllTextAsync(Path.Combine(marketplace, ".craft", "plugins", "marketplace.json"), $$"""
                {
                  "name": "shared",
                  "plugins": [{
                    "name": "{{PluginId}}",
                    "source": { "source": "local", "path": "./plugins/{{PluginId}}" },
                    "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
                    "category": "Testing"
                  }]
                }
                """, ct);
            Directory.CreateDirectory(userData);
            await File.WriteAllTextAsync(Path.Combine(userData, "config.json"), JsonSerializer.Serialize(new
            {
                Plugins = new { PluginRegistries = new[] { new { Name = "shared", SourceType = "local", Url = marketplace } } }
            }), ct);
            WriteWorkspaceConfig(peerWorkspace, [], []);
            WriteWorkspaceConfig(callerWorkspace, [], []);

            await using var oldReady = ReadyPipe(oldPipe);
            await using var newReady = ReadyPipe(newPipe);
            await using var peer = await RunningWebSocketAppServer.StartAsync(peerWorkspace, userData, ct);
            using var install = await peer.Wire.SendRequestAsync("plugin/install", new { id = PluginId }, ct: ct);
            Assert.Equal("applied", Result(install).GetProperty("outcome").GetString());
            using var created = await peer.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "dotcraft-desktop", userId = "local", workspacePath = peerWorkspace }
            }, ct: ct);
            Assert.True(Result(created).TryGetProperty("thread", out _));
            using var oldProcess = await StartedProcessAsync(oldReady);
            await using var caller = await RunningWebSocketAppServer.StartAsync(callerWorkspace, userData, ct);
            Assert.False(oldProcess.HasExited);

            WritePlugin(source, newPipe);
            using var refresh = await caller.Wire.SendRequestAsync(
                "marketplace/refresh", new { }, timeout: TimeSpan.FromSeconds(35), ct: ct);

            Assert.Empty(Result(refresh).GetProperty("errors").EnumerateArray());
            Assert.True(oldProcess.HasExited);
            Assert.Contains(newPipe, await File.ReadAllTextAsync(
                Path.Combine(userData, "plugins", PluginId, ".mcp.json"), ct), StringComparison.Ordinal);
            using var newProcess = await StartedProcessAsync(newReady);
            Assert.False(newProcess.HasExited);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }

        static NamedPipeServerStream ReadyPipe(string name) =>
            new(name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);

        async Task<Process> StartedProcessAsync(NamedPipeServerStream pipe)
        {
            await pipe.WaitForConnectionAsync(ct);
            using var reader = new StreamReader(pipe);
            using var ready = JsonDocument.Parse(Assert.IsType<string>(await reader.ReadLineAsync(ct)));
            return Process.GetProcessById(ready.RootElement.GetProperty("pid").GetInt32());
        }
    }

    private static JsonElement Result(JsonDocument response)
    {
        Assert.False(response.RootElement.TryGetProperty("error", out var error), error.ToString());
        return response.RootElement.GetProperty("result");
    }

    private static async Task CreateDirectoryAliasAsync(string link, string target, CancellationToken ct)
    {
        if (!OperatingSystem.IsWindows())
        {
            Directory.CreateSymbolicLink(link, target);
            return;
        }

        using var junction = Process.Start(new ProcessStartInfo("cmd.exe", $"/d /c mklink /J \"{link}\" \"{target}\"")
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        })!;
        await junction.WaitForExitAsync(ct);
        Assert.True(junction.ExitCode == 0, await junction.StandardError.ReadToEndAsync(ct));
    }

    private static string WriteWorkspaceConfig(string workspace, string[] disabledPlugins, string[] pluginRoots)
    {
        var craft = Path.Combine(workspace, ".craft");
        Directory.CreateDirectory(craft);
        var json = $$"""
            {
              "ProviderId": "test",
              "ProviderPreferences": { "test": { "Model": "test-model" } },
              "Providers": {
                "test": { "Protocol": "openai-chat-completions", "ApiKey": "test-key", "EndPoint": "http://127.0.0.1:9/v1" }
              },
              "DashBoard": { "Enabled": false },
              "Automations": { "Enabled": false },
              "Dreams": { "Enabled": false },
              "Memory": { "Personal": false },
              "Plugins": {
                "DisableDefaultPluginRegistry": true,
                "DisabledPlugins": {{JsonSerializer.Serialize(disabledPlugins)}},
                "PluginRoots": {{JsonSerializer.Serialize(pluginRoots)}}
              }
            }
            """;
        File.WriteAllText(Path.Combine(craft, "config.json"), json);
        return json;
    }

    private static void WritePlugin(string pluginRoot, string pipeName)
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{PluginId}}",
              "version": "1.0.0",
              "displayName": "MCP removal fixture",
              "description": "Fixture for shared plugin removal.",
              "capabilities": ["mcp"],
              "mcpServers": "./.mcp.json"
            }
            """);
        File.WriteAllText(Path.Combine(pluginRoot, ".mcp.json"), JsonSerializer.Serialize(new
        {
            mcpServers = new
            {
                state = new
                {
                    transport = "stdio",
                    command = "dotnet",
                    arguments = new[] { McpFixtureProcess.AssemblyPath, "stateful", "legacy", "--started-pipe", pipeName },
                    cwd = "./"
                }
            }
        }));
    }
}
