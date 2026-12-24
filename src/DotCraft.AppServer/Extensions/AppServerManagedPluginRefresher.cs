using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Hooks;
using DotCraft.Lsp;
using DotCraft.Plugins;
using DotCraft.Plugins.Marketplaces;
using DotCraft.Skills;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed record ManagedPluginRefreshResult(
    PluginDiscoveryResult? Discovery,
    IReadOnlyList<string> UpdatedPluginIds,
    List<Contract.MarketplaceFailure> Errors)
{
    public bool Changed => UpdatedPluginIds.Count > 0;
}

internal sealed class AppServerManagedPluginRefresher(
    SkillsLoader? skillsLoader,
    IAppConfigMonitor? appConfigMonitor,
    string? workspaceCraftPath,
    string? hostWorkspacePath,
    IReadOnlyList<string>? builtInPluginSourceRoots,
    AppServerMcpConfigService mcpConfig,
    LspServerManager? lspServerManager,
    IContextPageManager? contextPageManager,
    WorkspaceConfigEditor workspaceConfig,
    AppServerRuntimeConfigRefresher runtimeConfig,
    HookRunner? hookRunner,
    AppServerPluginManagementState managementState,
    ILogger? logger,
    PluginInstallationManager? installations,
    Func<string, string, CancellationToken, Task<IAsyncDisposable>>? quiescePeers = null)
{
    public PluginDiscoveryResult RefreshPluginRuntime()
    {
        var current = appConfigMonitor?.Current ?? new AppConfig();
        if (string.IsNullOrWhiteSpace(workspaceCraftPath))
            throw AppServerErrors.MethodNotFound(Contract.AppServerMethodNames.PluginList);

        var workspacePath = hostWorkspacePath
                            ?? Directory.GetParent(workspaceCraftPath)?.FullName
                            ?? throw new InvalidOperationException("The workspace path could not be resolved from DataPath.");
        return PluginRuntimeConfigurator.ConfigureSkillsLoader(
            skillsLoader,
            current,
            workspacePath,
            workspaceCraftPath,
            builtInPluginSourceRoots,
            logger);
    }

    private void RefreshHooksAfterPluginChange()
    {
        if (hookRunner == null)
            return;

        AppServerHookRuntimeRefresher.Refresh(
            hookRunner,
            appConfigMonitor,
            workspaceCraftPath,
            hostWorkspacePath,
            workspaceConfig,
            runtimeConfig,
            builtInPluginSourceRoots);
    }

    // Marketplace sources live in the user-global config file until the next reload, while
    // workspace-declared lists keep precedence over the global list.
    public void SyncConfiguredMarketplaces()
    {
        var current = appConfigMonitor?.Current;
        if (current == null || string.IsNullOrEmpty(workspaceCraftPath))
            return;

        var workspaceEntries = PluginsConfigPersistence.ReadPluginRegistries(
            Path.Combine(workspaceCraftPath, "config.json"));
        current.Plugins.PluginRegistries = workspaceEntries.Count > 0
            ? [.. workspaceEntries]
            : workspaceConfig.PersonalConfigPath is { } personalConfigPath
                ? [.. PluginsConfigPersistence.ReadPluginRegistries(personalConfigPath)]
                : [];
    }

    public static void PublishPluginRevision(string dataPath) =>
        AtomicConfigDocument.Update(
            Path.Combine(dataPath, "imports", "revision.json"),
            root => root["revision"] = Guid.NewGuid().ToString("N"));

    public static bool IsBlockingDeployDiagnosticForPlugin(PluginDiagnostic diagnostic, string pluginId) =>
        (diagnostic.Severity == PluginDiagnosticSeverity.Error || diagnostic.Code == "BuiltInPluginNotFound")
        && !string.IsNullOrWhiteSpace(diagnostic.PluginId)
        && PluginIds.EqualsCanonical(diagnostic.PluginId, pluginId);

    public async Task<PluginDiscoveryResult> FinalizePluginContributionRefreshAsync(
        string source,
        CancellationToken ct)
    {
        PluginDiscoveryService.ClearCache();
        var discovery = RefreshPluginRuntime();
        await mcpConfig.RefreshEffectiveServersAsync(
                await mcpConfig.GetWorkspaceServersAsync(ct).ConfigureAwait(false),
                ct)
            .ConfigureAwait(false);
        await runtimeConfig.RefreshMcpRuntimesAsync(ct).ConfigureAwait(false);
        await ReconnectEffectiveLspRuntimeAsync(ct).ConfigureAwait(false);
        RefreshHooksAfterPluginChange();
        NotifyContributionsChanged(source);
        AppServerContextInvalidation.MarkSkills(contextPageManager);
        return discovery;
    }

    public void NotifyContributionsChanged(string source) =>
        appConfigMonitor?.NotifyChanged(
            source,
            [ConfigChangeRegions.Plugins, ConfigChangeRegions.Skills, ConfigChangeRegions.Mcp, ConfigChangeRegions.Lsp, ConfigChangeRegions.Hooks]);

    public async Task RefreshMcpAfterConfigChangeAsync(CancellationToken ct)
    {
        await mcpConfig.RefreshEffectiveServersAsync(
                await mcpConfig.GetWorkspaceServersAsync(ct).ConfigureAwait(false),
                ct)
            .ConfigureAwait(false);
        await runtimeConfig.RefreshMcpRuntimesAsync(ct).ConfigureAwait(false);
    }

    public async Task<PluginRuntimeMutationResult> ChangeInstallationAsync(
        string pluginId,
        string pluginRoot,
        bool sharedWithPeers,
        Func<CancellationToken, Task> change,
        CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(PluginInstallationManager.StopDeadline);
        IAsyncDisposable? peers = null;
        try
        {
            if (sharedWithPeers && quiescePeers != null)
                peers = await quiescePeers(pluginId, pluginRoot, deadline.Token).ConfigureAwait(false);
        }
        catch (Exception exception) when (!ct.IsCancellationRequested)
        {
            logger?.LogWarning(exception, "Could not stop plugin {PluginId} in other workspaces", pluginId);
            return StopFailed();
        }

        await using var heldPeers = peers;
        try
        {
            return await installations!.ChangeAsync(pluginId, pluginRoot, _ => change(ct), deadline.Token)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return StopFailed();
        }

        PluginRuntimeMutationResult StopFailed() =>
            new(PluginRuntimeMutationOutcome.NotApplied, [], [PluginInstallationManager.StopFailed(pluginId)]);
    }

    public async Task RunStartupSyncAsync(
        string craftHome,
        PluginRegistrySyncService syncService,
        Action<Contract.PluginSnapshotUpdatedNotification> broadcastSnapshotUpdated,
        CancellationToken ct)
    {
        try
        {
            await ReconcileStartupAsync(
                    craftHome,
                    source: "startup/pluginReconcile",
                    notifyWhenUnchanged: false,
                    broadcastSnapshotUpdated,
                    ct)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            return;
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Startup managed plugin reconciliation failed");
        }

        PluginEntryStaging? entryStaging = null;
        try
        {
            var pluginsConfig = appConfigMonitor?.Current.Plugins ?? new AppConfig.PluginsConfig();
            var catalogChanged = await syncService.SyncDueAsync(pluginsConfig, force: false, ct).ConfigureAwait(false);
            try
            {
                var gitSync = await new MarketplaceManager(craftHome, workspaceConfig.PersonalConfigPath, logger: logger)
                    .SyncDueGitAsync(ct)
                    .ConfigureAwait(false);
                if (gitSync != null)
                {
                    catalogChanged |= gitSync.Marketplaces.Count > 0;
                    entryStaging = await PluginEntryStaging.FetchInstalledAsync(
                            Path.Combine(craftHome, "plugins"),
                            builtInPluginSourceRoots,
                            appConfigMonitor?.Current.Plugins,
                            craftHome,
                            marketplaceName: null,
                            ct)
                        .ConfigureAwait(false);
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger?.LogWarning(ex, "Plugin marketplace sync failed");
            }

            if (!catalogChanged && entryStaging is not { IsEmpty: false })
                return;

            await ReconcileStartupAsync(
                    craftHome,
                    source: "startup/registrySync",
                    notifyWhenUnchanged: catalogChanged,
                    broadcastSnapshotUpdated,
                    ct,
                    entryStaging)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Plugin registry sync failed");
        }
        finally
        {
            entryStaging?.Dispose();
        }
    }

    public async Task<ManagedPluginRefreshResult> RefreshManagedPluginsLockedAsync(
        string dataPath,
        string? marketplaceName,
        string source,
        bool notifyWhenUnchanged,
        bool requireSourceIdentity,
        CancellationToken ct,
        PluginEntryStaging? entryStaging = null)
    {
        var diagnostics = new List<PluginDiagnostic>(entryStaging?.Diagnostics ?? []);
        var deployer = new BuiltInPluginDeployer(
            Path.Combine(dataPath, "plugins"),
            builtInPluginSourceRoots,
            appConfigMonitor?.Current.Plugins ?? new AppConfig.PluginsConfig(),
            dataPath,
            logger,
            entryStaging);
        var pending = deployer.GetPendingUpdates(diagnostics, marketplaceName, requireSourceIdentity);
        if (pending.Count == 0 && !notifyWhenUnchanged)
        {
            PluginDiagnosticsLogger.Write(diagnostics, logger);
            return new ManagedPluginRefreshResult(null, [], []);
        }

        var updatedIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var pluginKey in pending)
        {
            ct.ThrowIfCancellationRequested();

            var pluginId = PluginIds.IdFromKey(pluginKey);
            Func<PluginDiagnostic?>? carryTrust = null;
            var change = await ChangeInstallationAsync(
                    pluginId,
                    Path.Combine(dataPath, "plugins", pluginId),
                    sharedWithPeers: true,
                    token =>
                    {
                        (var updated, carryTrust) = deployer.RefreshPlugin(pluginKey, diagnostics, requireSourceIdentity, token);
                        if (updated)
                            updatedIds.Add(pluginId);
                        return Task.CompletedTask;
                    },
                    ct)
                .ConfigureAwait(false);
            diagnostics.AddRange(change.Diagnostics);
            var admitted = change.Diagnostics.All(diagnostic =>
                diagnostic.Severity != PluginDiagnosticSeverity.Error || diagnostic.Code == "PluginContributionRestoreFailed");
            if (admitted && carryTrust?.Invoke() is { } warning)
                diagnostics.Add(warning);
        }

        PluginDiagnosticsLogger.Write(diagnostics, logger);
        PluginDiscoveryResult? discovery = null;
        if (updatedIds.Count > 0)
        {
            PublishPluginRevision(dataPath);
            discovery = RefreshPluginRuntime();
            NotifyContributionsChanged(source);
        }
        else if (notifyWhenUnchanged)
        {
            discovery = RefreshPluginRuntime();
            appConfigMonitor?.NotifyChanged(source, [ConfigChangeRegions.Plugins]);
        }

        var errors = diagnostics
            .Where(diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error)
            .Select(diagnostic => new Contract.MarketplaceFailure
            {
                Name = discovery?.Plugins.FirstOrDefault(plugin =>
                        PluginIds.EqualsCanonical(plugin.Manifest.Id, diagnostic.PluginId ?? string.Empty))?.MarketplaceName
                    ?? marketplaceName ?? diagnostic.PluginId ?? "plugins",
                Code = diagnostic.Code,
                Message = diagnostic.Message
            })
            .ToList();

        var sortedUpdatedIds = updatedIds
            .OrderBy(static id => id, StringComparer.Ordinal)
            .ToArray();

        return new ManagedPluginRefreshResult(discovery, sortedUpdatedIds, errors);
    }

    private Task ReconcileStartupAsync(
        string craftHome,
        string source,
        bool notifyWhenUnchanged,
        Action<Contract.PluginSnapshotUpdatedNotification> broadcastSnapshotUpdated,
        CancellationToken ct,
        PluginEntryStaging? entryStaging = null) =>
        managementState.RunMutationAsync(async token =>
        {
            var result = await RefreshManagedPluginsLockedAsync(
                    craftHome,
                    marketplaceName: null,
                    source,
                    notifyWhenUnchanged,
                    requireSourceIdentity: true,
                    token,
                    entryStaging)
                .ConfigureAwait(false);

            if (result.Changed || notifyWhenUnchanged)
            {
                var snapshotRevision = managementState.AdvanceSnapshotRevision(0);
                broadcastSnapshotUpdated(new Contract.PluginSnapshotUpdatedNotification
                {
                    SnapshotRevision = snapshotRevision,
                    PluginIds = Protocol.Optional<IReadOnlyList<string>>.FromValue(result.UpdatedPluginIds)
                });
            }

            return true;
        }, ct);

    private async Task ReconnectEffectiveLspRuntimeAsync(CancellationToken ct)
    {
        if (lspServerManager == null)
            return;

        ct.ThrowIfCancellationRequested();
        await lspServerManager.InitializeAsync(ct).ConfigureAwait(false);
    }
}
