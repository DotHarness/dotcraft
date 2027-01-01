using DotCraft.Configuration;
using DotCraft.Mcp;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private async Task RefreshRuntimeResourcesAsync(CancellationToken ct)
    {
        foreach (var refresher in runtimeRefreshers ?? [])
            await refresher.RefreshAsync(ct).ConfigureAwait(false);
    }

    private async Task<TurnExecutionResources> CaptureTurnExecutionResourcesAsync(ThreadRuntime runtime, CancellationToken ct)
    {
        await RefreshRuntimeResourcesAsync(ct).ConfigureAwait(false);
        var isExplicit = runtime.Thread.Composition is not null;
        var context = agentFactory.RuntimeContext;
        var config = _appConfigMonitor?.Current ?? context.Config;
        var providerId = runtime.Thread.Configuration?.ProviderId;
        providerId = string.IsNullOrWhiteSpace(providerId) ? config.ProviderId : providerId;
        AppConfig.ModelProviderConfig? provider = null;
        var usesSubscription = providerId is not null
            && config.Providers.TryGetValue(providerId.Trim(), out provider)
            && string.IsNullOrWhiteSpace(provider.BackendId)
            && ModelProviderAuthMethods.IsChatGptOAuth(provider.AuthMethod);
        if (usesSubscription && provider is { IsRemote: false })
        {
            await ModelProviderCatalog.FetchAsync(config, context.ChatClientRegistry.RuntimeResolver, providerId,
                cancellationToken: ct).ConfigureAwait(false);
        }

        var modelRuntime = usesSubscription
            ? context.ChatClientRegistry.ResolveMainRuntime(config, providerId, runtime.Thread.Configuration?.Model)
            : null;
        if (isExplicit || !_hasExplicitDefaultAgent || _forcePerThreadAgents || runtime.ToolSnapshotDirty
            || runtime.SubAgentModelCatalogPendingRefresh
            || (modelRuntime is not null && runtime.Agent is not null))
            await EnsurePerThreadAgentIfMissingAsync(runtime.Thread.Id, runtime.Thread, ct, modelRuntime).ConfigureAwait(false);
        if (runtime.McpManager is { } mcp)
        {
            await mcp.WaitForOptionalCatalogAsync(ct).ConfigureAwait(false);
            var unavailable = await mcp.ListUnavailableServersAsync(ct).ConfigureAwait(false);
            if (runtime.Thread.Configuration?.McpPolicy?.Servers is { } selectors)
            {
                var permitted = McpServerSelector.Resolve(selectors, mcp.ServerConfigs);
                unavailable = [.. unavailable.Where(server => permitted.Contains(server.Name))];
            }
            runtime.UnavailableMcpServers = unavailable;
            if (runtime.ToolSnapshotDirty)
                await EnsurePerThreadAgentIfMissingAsync(runtime.Thread.Id, runtime.Thread, ct, modelRuntime).ConfigureAwait(false);
        }
        TurnExecutionResources resources;
        using (await AcquireThreadAgentLockAsync(runtime.Thread.Id, ct).ConfigureAwait(false))
        {
            if (!_runtimeRegistry.IsCurrent(runtime.Thread.Id, runtime))
                throw new InvalidOperationException($"Thread '{runtime.Thread.Id}' runtime was replaced during Turn admission.");
            var agent = runtime.Agent ?? (isExplicit
                ? throw new InvalidOperationException("The explicit Thread has no resolved agent.")
                : DefaultAgent);
            var resolvedRuntime = modelRuntime
                ?? context.ChatClientRegistry.ResolveMainRuntime(config, providerId, runtime.Thread.Configuration?.Model);
            resources = new(
                agent,
                runtime.LatestToolSnapshot,
                runtime.ToolLocation,
                runtime.SubAgentModels,
                modelRuntime,
                runtime.Thread.Composition?.InheritPrompt == false ? null : agentFactory.GetCompactionPipeline(runtime.Thread.Id, config,
                    resolvedRuntime,
                    runtime.Thread.Configuration?.AutoCompactWindow),
                ToProviderMessageOrigin(resolvedRuntime));
        }
        return resources;
    }

    private ValueTask PrepareRemoteTurnAsync(string threadId, DotCraft.Tools.EffectiveToolSnapshot? snapshot,
        CancellationToken ct) => snapshot is not null && agentFactory?.RemoteToolHostClient is { } remote
            ? remote.PrepareTurnAsync(threadId, snapshot, ct) : ValueTask.CompletedTask;
}
