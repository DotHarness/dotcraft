using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Hosting;
using DotCraft.Modules;
using DotCraft.Runtime;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DotCraft.Tests.AppServer;

internal sealed class RunningWebSocketAppServer(
    WebSocketClientConnection client, Uri endpoint, CancellationTokenSource stop, Task run) : IAsyncDisposable
{
    public AppServerWireClient Wire => client.Wire;
    public Uri Endpoint => endpoint;
    public bool IsRunning => !run.IsCompleted;

    public static async Task<RunningWebSocketAppServer> StartAsync(string workspace, string userData, CancellationToken ct)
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
            return new RunningWebSocketAppServer(client, endpoint, stop, run);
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
        var descriptors = ConfigSchemaRegistrations.CreateDescriptorRegistry();
        var config = AppConfig.LoadWithGlobalFallback(
            Path.Combine(craftPath, "config.json"), Path.Combine(userData, "config.json"), descriptors);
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
            .AddSingleton<IConfigDescriptorRegistry>(descriptors)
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
