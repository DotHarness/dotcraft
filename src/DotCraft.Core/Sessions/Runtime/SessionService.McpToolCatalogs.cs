using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Plugins;
using DotCraft.Tools;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private readonly McpStdioConnectionPool _threadStdioConnections = new();
    private readonly McpToolCatalogCache _mcpCatalogCache = new();
    private readonly McpPluginConnections _threadPluginConnections = new();

    private McpPluginConnections PluginMcpConnections =>
        agentFactory.RuntimeContext.McpClientManager?.PluginConnections ?? _threadPluginConnections;

    public async Task<IAsyncDisposable> SuspendPluginMcpAsync(string pluginRoot, CancellationToken cancellationToken)
    {
        var suspension = await PluginMcpConnections.SuspendAsync(pluginRoot, cancellationToken).ConfigureAwait(false);
        _mcpCatalogCache.RemovePlugin(PluginInstallationPath.Normalize(pluginRoot));
        return suspension;
    }

    public Action<string, McpServerStatusSnapshot>? ThreadMcpStatusChangedForBroadcast { get; set; }

    public async Task<McpClientManager?> GetEffectiveMcpRuntimeAsync(
        string threadId,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(threadId);
        var thread = await GetOrLoadThreadAsync(threadId, cancellationToken).ConfigureAwait(false);
        if (thread.Status != ThreadStatus.Active || thread.Composition?.InheritTools == false)
            return null;
        var runtime = _runtimeRegistry.SetThread(thread);
        await runtime.McpRefresh.WaitAsync(cancellationToken).ConfigureAwait(false);
        using (await AcquireThreadAgentLockAsync(threadId, cancellationToken).ConfigureAwait(false))
        {
            EnsureMcpRuntimeOwner(thread, runtime);
            return await ReconcileMcpRuntimeAsync(
                thread, runtime, thread.Configuration ?? new ThreadConfiguration(), cancellationToken).ConfigureAwait(false);
        }
    }

    public async Task SetAdditionalMcpServersAsync(
        string threadId,
        IReadOnlyList<McpServerConfig> servers,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(threadId);
        ArgumentNullException.ThrowIfNull(servers);
        var normalized = servers
            .Where(static server => !string.IsNullOrWhiteSpace(server.Name))
            .Select(server =>
            {
                var clone = server.Clone();
                clone.Origin = McpServerOrigin.Thread(threadId, clone.Origin.DeclaredName ?? clone.Name);
                return clone;
            })
            .ToArray();
        await InvokeThreadCommandAsync(threadId, async commandCt =>
        {
            var thread = await GetOrLoadThreadAsync(threadId, commandCt).ConfigureAwait(false);
            if (thread.Composition is not null)
            {
                if (normalized.Length > 0)
                    throw new InvalidOperationException($"Explicitly composed Thread '{threadId}' does not accept additional MCP servers.");

                return;
            }

            var runtime = _runtimeRegistry.SetThread(thread);
            using (await AcquireThreadAgentLockAsync(threadId, commandCt).ConfigureAwait(false))
            {
                if (!runtime.SetAdditionalMcpServers(normalized))
                    return;
                if (thread.Status == ThreadStatus.Active)
                    SetThreadAgent(threadId, await BuildAgentForThreadAsync(thread, commandCt).ConfigureAwait(false));
                else
                    await runtime.ReleaseMcpAsync().ConfigureAwait(false);
            }
        }, cancellationToken).ConfigureAwait(false);
    }

    private void EnsureMcpRuntimeOwner(SessionThread thread, ThreadRuntime runtime)
    {
        if (thread.Status != ThreadStatus.Active || !_runtimeRegistry.IsCurrent(thread.Id, runtime))
            throw new InvalidOperationException($"Thread '{thread.Id}' has no active runtime.");
    }

    private async Task<McpClientManager?> ReconcileMcpRuntimeAsync(
        SessionThread thread,
        ThreadRuntime threadRuntimeState,
        ThreadConfiguration config,
        CancellationToken ct)
    {
        if (thread.Composition?.InheritTools == false)
            return null;

        var workspaceManager = agentFactory.RuntimeContext.McpClientManager;
        var additionalMcpServers = config.UseToolProfileOnly ? [] : threadRuntimeState.GetAdditionalMcpServers();
        var inheritedMcpServers = !config.UseToolProfileOnly && config.McpServers is null && workspaceManager is not null
            ? await workspaceManager.ListConfigsAsync(ct)
            : [];
        var effectiveMcpServers = McpServerComposition.Compose(
            thread.Id,
            config.UseToolProfileOnly ? [] : config.McpServers,
            inheritedMcpServers,
            additionalMcpServers);
        if (effectiveMcpServers.Count > 0
            || (!config.UseToolProfileOnly && (config.McpServers is not null || workspaceManager is not null)))
        {
            if (threadRuntimeState.McpManager is null)
            {
                var threadManager = new McpClientManager(dotCraftPaths, loggerFactory?.CreateLogger<McpClientManager>(),
                    workspaceManager?.ElicitationHandler)
                {
                    WaitForRuntimeRefresh = ct => threadRuntimeState.McpRefresh.WaitAsync(ct),
                    StdioConnectionPool = _threadStdioConnections,
                    CatalogCache = _mcpCatalogCache,
                    CatalogOwner = string.IsNullOrWhiteSpace(thread.UserId) ? null : (thread.OriginChannel, thread.UserId),
                    DeferCachedHttp = IsSubAgentThread(thread),
                    PluginConnections = PluginMcpConnections
                };
                threadRuntimeState.McpManager = threadManager;
                threadRuntimeState.McpStatusHandler = (sender, args) =>
                {
                    if (ReferenceEquals(sender, threadRuntimeState.McpManager))
                        ThreadMcpStatusChangedForBroadcast?.Invoke(thread.Id, args.Status);
                };
                threadManager.StatusChanged += threadRuntimeState.McpStatusHandler;
            }
            await threadRuntimeState.McpManager.ConnectAsync(effectiveMcpServers, ct);
        }
        else
        {
            await threadRuntimeState.ReleaseMcpConnectionsAsync();
        }
        return threadRuntimeState.McpManager;
    }

    private async Task<AgentRuntimeContext> PrepareMcpToolContextAsync(
        SessionThread thread,
        ThreadRuntime threadRuntimeState,
        ThreadConfiguration config,
        AgentRuntimeContext toolContext,
        CancellationToken ct)
    {
        var mcpManager = await ReconcileMcpRuntimeAsync(thread, threadRuntimeState, config, ct);
        toolContext = CloneContextWithMcpManager(toolContext, mcpManager);

        if (config.McpPolicy?.Servers is { Length: > 0 } selectors && toolContext.McpClientManager is { } manager)
        {
            var unmatched = selectors
                .Where(selector => !string.IsNullOrWhiteSpace(selector)
                                   && McpServerSelector.Find(selector.Trim(), manager.ServerConfigs) is null)
                .ToArray();
            if (unmatched.Length > 0)
                Logger?.LogWarning("Thread {ThreadId} MCP policy names servers that are not configured: {Servers}",
                    thread.Id, string.Join(", ", unmatched));
        }

        return toolContext;
    }

    private void AddMcpToolSource(List<IToolSource> sources, AgentRuntimeContext context, AppConfig config, bool profileOnly)
    {
        if (profileOnly) return;
        var contributors = mcpToolCatalogContributors?.ToArray() ?? [];
        if (context.McpClientManager is not null || contributors.Length > 0)
            sources.Add(new McpToolSource(context.McpClientManager, config, contributors));
    }
}
