using System.Diagnostics;
using System.IO.Pipes;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Hosting;
using DotCraft.McpTestServer;
using DotCraft.Modules;
using DotCraft.Runtime;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class AppServerGlobalPluginRemovalTests
{
    private const string PluginId = "removal-fixture";

    [Fact]
    public async Task Remove_StopsPeerMcpProcessBeforeDeletingSharedInstallation()
    {
        var root = Path.Combine(Path.GetTempPath(), $"dotcraft-plugin-removal-{Guid.NewGuid():N}");
        var userData = Path.Combine(root, "user-data");
        var peerWorkspace = Path.Combine(root, "peer");
        var callerWorkspace = Path.Combine(root, "caller");
        var pluginRoot = Path.Combine(userData, "plugins", PluginId);
        var pipeName = $"dotcraft-mcp-started-{Guid.NewGuid():N}";

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = deadline.Token;
        try
        {
            var peerConfig = WriteWorkspaceConfig(peerWorkspace, []);
            var callerConfig = WriteWorkspaceConfig(callerWorkspace, [PluginId]);
            WritePlugin(pluginRoot, pipeName);
            await File.WriteAllTextAsync(Path.Combine(userData, "config.json"), "{}", ct);

            await using var readyPipe = new NamedPipeServerStream(
                pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
            var pipeReady = readyPipe.WaitForConnectionAsync(ct);
            await using var peer = await RunningHost.StartAsync(peerWorkspace, userData, ct);
            await pipeReady;
            using var reader = new StreamReader(readyPipe);
            using var ready = JsonDocument.Parse(Assert.IsType<string>(await reader.ReadLineAsync(ct)));
            Assert.Equal(".", Path.GetRelativePath(pluginRoot, ready.RootElement.GetProperty("cwd").GetString()!));
            using var mcp = Process.GetProcessById(ready.RootElement.GetProperty("pid").GetInt32());

            await using var caller = await RunningHost.StartAsync(callerWorkspace, userData, ct);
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
            Directory.Delete(root, recursive: true);
        }
    }

    private static JsonElement Result(JsonDocument response)
    {
        Assert.False(response.RootElement.TryGetProperty("error", out var error), error.ToString());
        return response.RootElement.GetProperty("result");
    }

    private static string WriteWorkspaceConfig(string workspace, string[] disabledPlugins)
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
                "DisabledPlugins": {{JsonSerializer.Serialize(disabledPlugins)}}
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

    private sealed class RunningHost(
        WebSocketClientConnection client, CancellationTokenSource stop, Task run) : IAsyncDisposable
    {
        public AppServerWireClient Wire => client.Wire;
        public bool IsRunning => !run.IsCompleted;

        public static async Task<RunningHost> StartAsync(string workspace, string userData, CancellationToken ct)
        {
            var listener = new ListenerReady();
            var stop = new CancellationTokenSource();
            var run = RunAsync(workspace, userData, listener, stop.Token);
            WebSocketClientConnection? client = null;
            try
            {
                if (await Task.WhenAny(run, listener.Port.Task).WaitAsync(ct) == run)
                {
                    await run;
                    throw new InvalidOperationException("The AppServer stopped before it bound its listener.");
                }

                var endpoint = new Uri($"ws://127.0.0.1:{await listener.Port.Task}/ws");
                client = await WebSocketClientConnection.ConnectAsync(endpoint, ct: ct);
                using (await client.Wire.InitializeAsync(ct: ct)) { }
                return new RunningHost(client, stop, run);
            }
            catch
            {
                if (client != null)
                    await client.DisposeAsync();
                stop.Cancel();
                try { await run.WaitAsync(TimeSpan.FromSeconds(10)); } catch { }
                stop.Dispose();
                throw;
            }
        }

        private static async Task RunAsync(
            string workspace, string userData, ListenerReady listener, CancellationToken ct)
        {
            var craftPath = Path.Combine(workspace, ".craft");
            var config = AppConfig.LoadWithGlobalFallback(
                Path.Combine(craftPath, "config.json"), Path.Combine(userData, "config.json"));
            config.SetSection("AppServer", new AppServerConfig
            {
                Mode = AppServerMode.WebSocket,
                WebSocket = new WebSocketServerConfig { Host = "127.0.0.1", Port = 0 }
            });

            var modules = new ModuleRegistry();
            var factories = new HostFactoryRegistry();
            ModuleRegistrations.RegisterAll(modules, factories);
            using var loggerFactory = LoggerFactory.Create(builder => builder.AddProvider(listener));
            var services = new ServiceCollection()
                .AddSingleton<ILoggerFactory>(loggerFactory)
                .AddSingleton(modules)
                .AddSingleton<IConfigSchemaProvider>(ConfigSchemaRegistrations.CreateSchemaProvider())
                .AddSingleton<IConfigDescriptorRegistry>(ConfigSchemaRegistrations.CreateDescriptorRegistry())
                .AddOpenAIModelProvider()
                .AddDotCraftRuntime(new DotCraftRuntimeOptions
                {
                    Config = config,
                    WorkspacePath = workspace,
                    DataPath = craftPath,
                    UserDataPath = userData
                });

            var (provider, host) = new HostBuilder(modules, factories, config, "app-server").Build(services);
            await using var serviceProvider = (ServiceProvider)provider;
            await using var appServer = Assert.IsType<AppServerHost>(host);
            await appServer.RunAsync(ct);
        }

        public async ValueTask DisposeAsync()
        {
            try
            {
                await client.DisposeAsync();
            }
            finally
            {
                stop.Cancel();
                try { await run.WaitAsync(TimeSpan.FromSeconds(10)); }
                finally { stop.Dispose(); }
            }
        }
    }

    private sealed class ListenerReady : ILoggerProvider, ILogger
    {
        public TaskCompletionSource<int> Port { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public ILogger CreateLogger(string categoryName) =>
            categoryName == typeof(AppServerHost).FullName ? this : NullLogger.Instance;

        public bool IsEnabled(LogLevel logLevel) => true;

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state,
            Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (state is not IEnumerable<KeyValuePair<string, object?>> properties)
                return;

            foreach (var (key, value) in properties)
                if (key == "Port" && value is int port)
                    Port.TrySetResult(port);
        }

        public void Dispose() { }
    }
}
