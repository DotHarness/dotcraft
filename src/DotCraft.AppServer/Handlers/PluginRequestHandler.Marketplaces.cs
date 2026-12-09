using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Plugins.Marketplaces;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed partial class PluginRequestHandler
{
    private async Task<AppServerTypedResult<Contract.MarketplaceAddResult>> HandleMarketplaceAddAsync(
        AppServerTypedRequest<Contract.MarketplaceAddParams> request,
        CancellationToken ct)
    {
        RequireMarketplaceSupport(Protocol.AppServer.AppServerMethodNames.MarketplaceAdd);
        var p = request.Params;
        var commitToken = EnterMutationCommit(ct);

        var result = await RunMarketplaceOperationAsync(
            () => CreateMarketplaceManager().AddAsync(
                new MarketplaceAddRequest(
                    Read(p.Source) ?? string.Empty,
                    Read(p.Ref),
                    Read(p.SparsePaths)?.ToList(),
                    Read(p.MarketplacePath)),
                commitToken)).ConfigureAwait(false);

        var discovery = NotifyMarketplaceChanged(Protocol.AppServer.AppServerMethodNames.MarketplaceAdd);
        var wireResult = new Contract.MarketplaceAddResult
            {
                Marketplace = MapMarketplaceToWire(result.Marketplace, discovery),
                AlreadyAdded = result.AlreadyAdded
            };
        return result.AlreadyAdded
            ? AppServerTypedResult<Contract.MarketplaceAddResult>.FromResult(wireResult)
            : await WriteMarketplaceMutationAsync(request.Message, wireResult, ct).ConfigureAwait(false);
    }

    private async Task<AppServerTypedResult<Contract.MarketplaceRemoveResult>> HandleMarketplaceRemoveAsync(
        AppServerTypedRequest<Contract.MarketplaceRemoveParams> request,
        CancellationToken ct)
    {
        RequireMarketplaceSupport(Protocol.AppServer.AppServerMethodNames.MarketplaceRemove);
        var name = Read(request.Params.Name);
        if (string.IsNullOrWhiteSpace(name))
            throw AppServerErrors.InvalidParams("'name' is required.");
        var commitToken = EnterMutationCommit(ct);

        MarketplaceRemoveOutcome removed;
        try
        {
            removed = CreateMarketplaceManager().Remove(name);
        }
        catch (MarketplaceException ex)
        {
            throw AppServerErrors.Marketplace(ex.Code, ex.Message, name);
        }

        NotifyMarketplaceChanged(Protocol.AppServer.AppServerMethodNames.MarketplaceRemove);
        return await WriteMarketplaceMutationAsync(
            request.Message,
            new Contract.MarketplaceRemoveResult
            {
                Name = removed.Name,
                RemovedRoot = OmitIfNull(removed.RemovedRoot)
            },
            ct).ConfigureAwait(false);
    }

    private async Task<AppServerTypedResult<Contract.MarketplaceRefreshResult>> HandleMarketplaceRefreshAsync(
        AppServerTypedRequest<Contract.MarketplaceRefreshParams> request,
        CancellationToken ct)
    {
        RequireMarketplaceSupport(Protocol.AppServer.AppServerMethodNames.MarketplaceRefresh);
        var commitToken = EnterMutationCommit(ct);
        var name = Read(request.Params.Name);
        var result = await RunMarketplaceOperationAsync(
            () => CreateMarketplaceManager().RefreshAsync(name, commitToken, appConfigMonitor?.Current?.Plugins))
            .ConfigureAwait(false);

        SyncConfiguredMarketplaces();
        var dataPath = PluginDataPath("user");
        using var entryStaging = await PluginEntryStaging.FetchInstalledAsync(
                Path.Combine(dataPath, "plugins"),
                builtInPluginSourceRoots,
                appConfigMonitor?.Current.Plugins,
                dataPath,
                name,
                commitToken)
            .ConfigureAwait(false);
        var refresh = await managedPluginRefresher.RefreshManagedPluginsLockedAsync(
                dataPath,
                name,
                Contract.AppServerMethodNames.MarketplaceRefresh,
                notifyWhenUnchanged: true,
                requireSourceIdentity: false,
                commitToken,
                entryStaging)
            .ConfigureAwait(false);
        var discovery = refresh.Discovery!;
        return await WriteMarketplaceMutationAsync(
            request.Message,
            new Contract.MarketplaceRefreshResult
            {
                Marketplaces = result.Marketplaces.Select(entry => MapMarketplaceToWire(entry, discovery)).ToList(),
                Errors = result.Errors
                .Select(failure => new Contract.MarketplaceFailure
                {
                    Name = failure.Name,
                    Code = failure.Code,
                    Message = failure.Message
                })
                .Concat(refresh.Errors)
                .ToList()
            },
            ct,
            refresh.UpdatedPluginIds).ConfigureAwait(false);
    }

    private void RequireMarketplaceSupport(string method)
    {
        if (string.IsNullOrEmpty(workspaceCraftPath))
            throw AppServerErrors.MethodNotFound(method);
    }

    private static async Task<T> RunMarketplaceOperationAsync<T>(Func<Task<T>> operation)
    {
        try
        {
            return await operation().ConfigureAwait(false);
        }
        catch (MarketplaceException ex)
        {
            throw AppServerErrors.Marketplace(ex.Code, ex.Message);
        }
    }

    private MarketplaceManager CreateMarketplaceManager()
    {
        var configPath = workspaceConfig.RequirePersonalConfigPath("marketplace persistence");
        var userDataPath = Path.GetDirectoryName(configPath)
            ?? throw new InvalidOperationException("UserDataPath is required for marketplace persistence.");
        return new MarketplaceManager(userDataPath, configPath);
    }

    private PluginDiscoveryResult NotifyMarketplaceChanged(string source)
    {
        SyncConfiguredMarketplaces();
        var discovery = RefreshPluginRuntime();
        appConfigMonitor?.NotifyChanged(source, [ConfigChangeRegions.Plugins]);
        return discovery;
    }

    private async Task<AppServerTypedResult<TResult>> WriteMarketplaceMutationAsync<TResult>(
        AppServerIncomingMessage message,
        TResult result,
        CancellationToken ct,
        IReadOnlyList<string>? updatedPluginIds = null)
        where TResult : class
    {
        AdvancePluginSnapshotRevision();
        var notification = new Contract.PluginSnapshotUpdatedNotification
        {
            SnapshotRevision = CurrentPluginSnapshotRevision,
            PluginIds = Protocol.Optional<IReadOnlyList<string>>.FromValue(updatedPluginIds ?? Array.Empty<string>())
        };
        var responseBarrier = QueuePluginSnapshotUpdated(notification);
        managementState.CompleteCurrentMutation();

        var responseFailure = await TryWriteMutationResponseAsync(message, result, ct).ConfigureAwait(false);
        responseBarrier?.TrySetResult();
        try
        {
            if (responseBarrier == null && responseFailure == null)
                await NotifyInitiatingPluginSnapshotUpdatedAsync(notification, ct).ConfigureAwait(false);
        }
        catch when (responseFailure != null)
        {
            // The initiating transport already failed; a host broadcast has still completed.
        }

        responseFailure?.Throw();
        return AppServerTypedResult<TResult>.Written;
    }

    private void SyncConfiguredMarketplaces() =>
        managedPluginRefresher.SyncConfiguredMarketplaces();

    private List<Contract.MarketplaceInfo> BuildMarketplaceList(PluginDiscoveryResult discovery)
    {
        if (string.IsNullOrEmpty(workspaceCraftPath))
            return [];

        try
        {
            return CreateMarketplaceManager()
                .List()
                .Select(entry => MapMarketplaceToWire(entry, discovery))
                .ToList();
        }
        catch (MarketplaceException)
        {
            return [];
        }
    }

    private static Contract.MarketplaceInfo MapMarketplaceToWire(MarketplaceEntry entry, PluginDiscoveryResult discovery) =>
        new()
        {
            Name = entry.Name,
            DisplayName = OmitIfNull(entry.DisplayName),
            SourceType = entry.Kind.ToString().ToLowerInvariant(),
            Source = entry.Source,
            Ref = OmitIfNull(entry.Ref),
            SparsePaths = entry.SparsePaths.ToArray(),
            MarketplacePath = entry.MarketplacePath,
            Root = OmitIfNull(entry.Root),
            LastUpdated = OmitIfNull(entry.LastUpdated),
            Revision = OmitIfNull(entry.Revision),
            Removable = entry.Removable,
            PluginIds = discovery.CatalogEntries
                .Where(plugin => string.Equals(plugin.MarketplaceName, entry.Name, StringComparison.OrdinalIgnoreCase))
                .Select(plugin => plugin.Manifest.Id)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList()
        };
}
