using DotCraft.Workspaces;
using DotCraft.AppServer;
using DotCraft.CLI;
using DotCraft.Common;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Dreams;
using DotCraft.Logging;
using DotCraft.Modules;
using DotCraft.Plugins;
using DotCraft.Runtime;
using DotCraft.Security;
using DotCraft.Tracing;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Spectre.Console;
using DotCraft.Sessions;
using DotCraft.Agents;
using DotCraft.Hosting;

namespace DotCraft.Channels;

public sealed partial class ChannelRunner : IAsyncDisposable, IChannelStatusProvider, IChannelRuntimeProvider
{
    private readonly IServiceProvider _sp;
    private readonly AppConfig _config;
    private readonly DotCraftPaths _paths;
    private readonly ModuleRegistry _moduleRegistry;
    private readonly ChannelRuntimeRegistry _channels;
    private readonly TraceStore? _dashboardTraceStore;
    private readonly List<Task> _channelTasks = [];
    private readonly object _channelsLock = new();

    private ISessionService? _sessionService;
    private PathBlacklist? _pathBlacklist;

    private WebApplication? _dashboard;
    private CancellationTokenSource? _channelCts;
    private bool _stopped;

    /// <summary>
    /// Public URL of the DashBoard UI (…/dashboard), or null when DashBoard is not hosted.
    /// </summary>
    public string? DashBoardUrl { get; private set; }

    private ChannelRunner(
        IServiceProvider sp,
        AppConfig config,
        DotCraftPaths paths,
        ModuleRegistry moduleRegistry,
        ChannelRuntimeRegistry channels,
        TraceStore? dashboardTraceStore)
    {
        _sp = sp;
        _config = config;
        _paths = paths;
        _moduleRegistry = moduleRegistry;
        _channels = channels;
        _dashboardTraceStore = dashboardTraceStore;
        ChannelPlugins = new ChannelPluginWorkspace(paths, config, AppVersion.Informational, WebSocketEnabled, ReadChannelSelections);
    }

    public static ChannelRunner CreateForAppServer(
        IServiceProvider sp,
        AppConfig config,
        DotCraftPaths paths,
        ModuleRegistry registry)
    {
        var traceStore = !ManagedAppServerEnvironment.IsManaged && config.DashBoard.Enabled
            ? sp.GetService<TraceStore>()
            : null;
        if (traceStore != null)
            ValidateDashboardPort(config);

        return new ChannelRunner(sp, config, paths, registry,
            sp.GetRequiredService<ChannelRuntimeRegistry>(), traceStore);
    }

    private static void ValidateDashboardPort(AppConfig config)
    {
        var appServer = config.GetSection<AppServerConfig>("AppServer");
        if (appServer.Mode is not (AppServerMode.WebSocket or AppServerMode.StdioAndWebSocket))
            return;

        var wsPort = appServer.WebSocket.Port;
        var wsHost = NormalizeHost(appServer.WebSocket.Host);

        if (config.DashBoard.Port == wsPort
            && NormalizeHost(config.DashBoard.Host) == wsHost)
        {
            throw new InvalidOperationException(
                $"DashBoard cannot use the same address as AppServer WebSocket ({wsHost}:{wsPort}). Change DashBoard.Port or AppServer.WebSocket.Port.");
        }
    }

    private static string NormalizeHost(string host)
    {
        if (host is "::1" or "[::1]")
            return "127.0.0.1";
        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
            return "127.0.0.1";
        return host;
    }

    public void Initialize(ISessionService sessionService, DreamsService? dreamsService = null)
    {
        _sessionService = sessionService;
        _pathBlacklist = _sp.GetRequiredService<PathBlacklist>();
        if (_dashboardTraceStore == null)
            return;

        var builder = WebApplication.CreateBuilder(WebHostOptions.Create());
        AppServerDashboard.ConfigureServices(builder.Services, _sp);
        builder.Logging.ClearProviders();
        _dashboard = builder.Build();
        var baseUrl = $"http://{_config.DashBoard.Host}:{_config.DashBoard.Port}";
        _dashboard.Urls.Add(baseUrl);
        AppServerDashboard.MapWorkspace(
            _dashboard, _sp.GetRequiredService<WorkspaceRuntime>(), _dashboardTraceStore, sessionService, dreamsService);
        DashBoardUrl = $"{baseUrl}/dashboard";
    }

    public void StartDashboard()
    {
        if (_dashboard == null)
            return;

        _ = _dashboard.RunAsync();
        AnsiConsole.MarkupLine(
            $"[green]DashBoard started at[/] [link={DashBoardUrl}]{DashBoardUrl}[/]");
    }

    private ChannelHost CreateChannelHost_NoLock(ChannelEntry channel)
    {
        var approvalService = new SessionScopedApprovalService(new ConsoleApprovalService(new SpectreApprovalPrompt()));

        return new ChannelHost(
            channel,
            _sessionService!,
            AppVersion.Informational,
            _moduleRegistry,
            _paths,
            _sp.GetRequiredService<ChatClientRegistry>(),
            _sp.GetRequiredService<ModelProviderRegistry>(),
            _pathBlacklist,
            approvalService,
            streamDebugLogger: _sp.GetService<SessionStreamDebugLogger>(),
            appConfigMonitor: _sp.GetService<IAppConfigMonitor>(),
            protocolExtensions: _sp.GetServices<IAppServerProtocolExtension>(),
            originPresentationProviders: _sp.GetServices<IThreadOriginPresentationProvider>(),
            loggerFactory: _sp.GetService<ILoggerFactory>(),
            wireRuntimeAdditionalContextProvider: _sp.GetRequiredService<WireRuntimeAdditionalContextProvider>(),
            contextPageManager: _sp.GetService<IContextPageManager>(),
            contributions: _sp.GetService<DotCraft.Contributions.IContributionView>(),
            commandRegistry: _sp.GetRequiredService<DotCraft.Commands.Core.CommandRegistry>(),
            pluginInstallations: _sp.GetService<PluginInstallationManager>());
    }

    private void UpdateChannelSelection(ChannelEntry entry)
    {
        lock (_channelsLock)
        {
            _config.Channels.RemoveAll(c => string.Equals(c.Name, entry.Name, StringComparison.OrdinalIgnoreCase));
            _config.Channels.Add(entry with { });
        }
    }

    public void BeginChannelLoops(CancellationToken cancellationToken)
    {
        if (_sessionService == null)
            throw new InvalidOperationException("Call Initialize before BeginChannelLoops.");

        _channelCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var pluginToken = _channelCts.Token;
        _pluginReconciliation = Task.Run(() => WatchPluginChannelsAsync(pluginToken), pluginToken);
    }

    public async Task StopAsync()
    {
        if (_stopped)
            return;

        if (_channelCts != null)
        {
            try
            {
                await _channelCts.CancelAsync();
            }
            catch
            {
                // ignored
            }
        }

        if (_pluginReconciliation != null)
        {
            try { await _pluginReconciliation; }
            catch (OperationCanceledException) { }
            _pluginReconciliation = null;
        }
        foreach (var name in _pluginProcesses.Keys.ToArray())
            await StopPluginChannelAsync(name);

        await Task.WhenAll(_channelTasks);
        _channelTasks.Clear();

        _channelCts?.Dispose();
        _channelCts = null;

        if (_dashboard != null)
        {
            await _dashboard.StopAsync();
            await _dashboard.DisposeAsync();
            _dashboard = null;
        }

        _stopped = true;
    }

    public IReadOnlyList<ChannelStatusSnapshot> GetChannelStatuses()
    {
        var result = new List<ChannelStatusSnapshot>();
        Dictionary<string, ChannelHost> hosts;
        List<ChannelEntry> channelSelections;
        Dictionary<string, string> pluginFailures;
        lock (_channelsLock)
        {
            hosts = _pluginProcesses.ToDictionary(p => p.Key, p => p.Value.Host, StringComparer.OrdinalIgnoreCase);
            channelSelections = _config.Channels.ToList();
            pluginFailures = new Dictionary<string, string>(_pluginFailures, StringComparer.OrdinalIgnoreCase);
        }

        var selectedChannels = ChannelEntryMap.ToDictionaryByNameLastWins(channelSelections);

        foreach (var (name, channelEntry) in selectedChannels)
        {
            hosts.TryGetValue(name, out var host);
            result.Add(new ChannelStatusSnapshot
            {
                Name = name,
                Category = "social",
                PluginId = channelEntry.PluginId,
                Enabled = channelEntry.Enabled,
                Running = host?.IsAdapterConnected ?? false,
                RuntimeState = host?.RuntimeState
                    ?? (pluginFailures.ContainsKey(name) ? ChannelRuntimeStates.Failed
                        : channelEntry.Enabled ? ChannelRuntimeStates.Starting : ChannelRuntimeStates.Stopped),
                FailureCode = host?.FailureCode ?? pluginFailures.GetValueOrDefault(name)
            });
        }

        return result.OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    public IReadOnlyList<string> GetRecentChannelLogs(string channelName, int? tail = null)
    {
        if (string.IsNullOrWhiteSpace(channelName))
            return [];

        lock (_channelsLock)
        {
            return _pluginProcesses.TryGetValue(channelName, out var process) ? process.Host.GetRecentLogs(tail) : [];
        }
    }

    public Task<IReadOnlyList<string>?> GetConfigOptionAvailabilityAsync(string channelName, string key, CancellationToken ct)
    {
        ChannelHost? host;
        lock (_channelsLock)
        {
            host = _pluginProcesses.GetValueOrDefault(channelName)?.Host;
        }
        return host?.GetConfigOptionAvailabilityAsync(key, ct) ?? Task.FromResult<IReadOnlyList<string>?>(null);
    }

    private static async Task RunChannelAsync(ChannelHost channel, CancellationToken ct)
    {
        try
        {
            await channel.StartAsync(ct);
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown
        }
        catch (Exception ex)
        {
            AnsiConsole.MarkupLine(
                $"[grey][[Channels]][/] [red]Channel '{Markup.Escape(channel.Name)}' failed: {Markup.Escape(ex.Message)}[/]");
        }
    }

    public ValueTask DisposeAsync() => new(StopAsync());
}
