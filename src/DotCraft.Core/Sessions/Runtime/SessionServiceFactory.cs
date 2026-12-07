using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Logging;
using DotCraft.Mcp;
using DotCraft.Plugins;
using DotCraft.Security;
using DotCraft.Tools.BackgroundTerminals;
using DotCraft.Tools;
using DotCraft.Tracing;
using DotCraft.Workspaces;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

/// <summary>
/// Factory helper that constructs a <see cref="SessionService"/> from an already-built
/// <see cref="DotCraft.Agents.AgentFactory"/>, an optional default <see cref="ChatClientAgent"/>,
/// and shared DI services. When omitted, the default agent is built on first use.
/// </summary>
public static class SessionServiceFactory
{
    /// <summary>
    /// Creates a <see cref="SessionService"/> by resolving <see cref="SessionPersistenceService"/>,
    /// <see cref="SessionGate"/>, <see cref="HookRunner"/>, and <see cref="TraceCollector"/>
    /// from the provided service provider.
    /// </summary>
    public static SessionService Create(
        AgentFactory agentFactory,
        ChatClientAgent? agent,
        IServiceProvider sp)
    {
        var loggerFactory = sp.GetService<ILoggerFactory>();
        var appConfigMonitor = sp.GetService<IAppConfigMonitor>();
        sp.GetService<CommonToolApprovalEvaluator>()?.Bind(agentFactory.RuntimeContext.ApprovalService);
        var sessionService = new SessionService(
            agentFactory,
            agent,
            sp.GetRequiredService<SessionPersistenceService>(),
            sp.GetRequiredService<SessionGate>(),
            sp.GetService<HookRunner>(),
            sp.GetService<TraceCollector>(),
            sp.GetService<UsageStatisticsStore>(),
            logger: loggerFactory?.CreateLogger<SessionService>(),
            approvalStore: sp.GetService<ApprovalStore>(),
            toolProfileRegistry: sp.GetService<IToolProfileRegistry>(),
            sessionStreamDebugLogger: sp.GetService<SessionStreamDebugLogger>(),
            backgroundTerminalService: sp.GetService<IBackgroundTerminalService>(),
            appConfigMonitor: appConfigMonitor,
            pluginToolSourceProviders: sp.GetServices<IThreadPluginToolSourceProvider>(),
            toolDispatchPolicyRegistry: sp.GetService<ThreadToolDispatchPolicyRegistry>(),
            mcpAppTransientContextStore: sp.GetService<McpAppTransientContextStore>(),
            threadLifecycleObservers: sp.GetServices<IThreadLifecycleObserver>(),
            subAgentGuidanceProviders: sp.GetServices<ISubAgentGuidanceProvider>(),
            dotCraftPaths: sp.GetService<DotCraftPaths>(),
            loggerFactory: loggerFactory,
            runtimeRefreshers: sp.GetServices<ISessionRuntimeRefresher>(),
            toolSnapshotFinalizers: sp.GetServices<IToolSnapshotFinalizer>(),
            backgroundTaskKinds: sp.GetServices<IBackgroundTaskKind>(),
            mcpToolCatalogContributors: sp.GetServices<IMcpToolCatalogContributor>(),
            threadToolSources: sp.GetService<ThreadToolSourceCatalog>());
        sessionService.ThreadTitleGenerator = new ModelThreadTitleGenerator(
            agentFactory.RuntimeContext.ChatClientRegistry,
            () => appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config,
            events: agentFactory.ModelRequestEvents);
        sp.GetService<ToolInvocationRecorderRouter>()?.Bind(sessionService);
        sessionService.AttachRemoteRouteNotices();
        sessionService.AttachTerminalNotices();
        sessionService.AttachApprovalPolicyChanges();
        BindSessionServiceConsumers(sp, sessionService);
        return sessionService;
    }

    internal static void BindSessionServiceConsumers(IServiceProvider services, ISessionService sessionService)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(sessionService);

        foreach (var consumer in services.GetServices<ISessionServiceConsumer>())
            consumer.SetSessionService(sessionService);
    }
}
