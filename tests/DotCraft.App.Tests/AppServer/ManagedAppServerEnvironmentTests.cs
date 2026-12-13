using DotCraft.AppServer;
using DotCraft.Channels;
using DotCraft.Configuration;
using DotCraft.Modules;
using DotCraft.Tracing;
using DotCraft.Workspaces;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class ManagedAppServerEnvironmentTests
{
    [Fact]
    public void ApplyTo_ConfiguresManagedWebSocket()
    {
        var config = new AppConfig();
        var env = new Dictionary<string, string?>
        {
            [ManagedAppServerEnvironment.ManagedFlag] = "1",
            [ManagedAppServerEnvironment.WebSocketHost] = "127.0.0.1",
            [ManagedAppServerEnvironment.WebSocketPort] = "43101",
            [ManagedAppServerEnvironment.WebSocketToken] = "ws-token"
        };

        WithEnvironment(env, () => ManagedAppServerEnvironment.ApplyTo(config));

        var appServer = config.GetSection<AppServerConfig>("AppServer");
        Assert.Equal(AppServerMode.StdioAndWebSocket, appServer.Mode);
        Assert.Equal("127.0.0.1", appServer.WebSocket.Host);
        Assert.Equal(43101, appServer.WebSocket.Port);
        Assert.Equal("ws-token", appServer.WebSocket.Token);
    }

    [Fact]
    public async Task ChannelRunner_RejectsWebSocketAddressOnlyForStandaloneDashboard()
    {
        var config = new AppConfig();
        config.DashBoard.Enabled = true;
        config.DashBoard.Host = "localhost";
        config.SetSection("AppServer", new AppServerConfig
        {
            Mode = AppServerMode.StdioAndWebSocket,
            WebSocket = new WebSocketServerConfig { Host = "127.0.0.1", Port = config.DashBoard.Port }
        });
        using var services = new ServiceCollection()
            .AddSingleton(new TraceStore())
            .AddSingleton<ChannelRuntimeRegistry>()
            .BuildServiceProvider();
        var paths = DotCraftPaths.Create(".", ".craft");
        ChannelRunner Create() => ChannelRunner.CreateForAppServer(services, config, paths, new ModuleRegistry());

        var env = new Dictionary<string, string?> { [ManagedAppServerEnvironment.ManagedFlag] = "0" };
        WithEnvironment(env, () => Assert.Throws<InvalidOperationException>(() => Create()));

        env[ManagedAppServerEnvironment.ManagedFlag] = "1";
        ChannelRunner? managed = null;
        WithEnvironment(env, () => managed = Create());
        await managed!.DisposeAsync();
    }

    private static void WithEnvironment(IReadOnlyDictionary<string, string?> values, Action action)
    {
        var previous = values.ToDictionary(
            pair => pair.Key,
            pair => Environment.GetEnvironmentVariable(pair.Key),
            StringComparer.Ordinal);
        try
        {
            foreach (var (key, value) in values)
                Environment.SetEnvironmentVariable(key, value);

            action();
        }
        finally
        {
            foreach (var (key, value) in previous)
                Environment.SetEnvironmentVariable(key, value);
        }
    }
}
