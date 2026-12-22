using DotCraft.Plugins;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed partial class PluginRequestHandler
{
    private async Task<AppServerTypedResult<Contract.PluginOperationResult>> HandlePluginRemoveAsync(
        AppServerTypedRequest<Contract.PluginRemoveParams> request,
        CancellationToken ct)
    {
        if (string.IsNullOrEmpty(workspaceCraftPath))
            throw AppServerErrors.MethodNotFound(Contract.AppServerMethodNames.PluginRemove);

        var pluginId = RequireLifecyclePluginId(request.Params.Id);
        var before = RefreshPluginRuntime();
        var plugin = before.Plugins.FirstOrDefault(candidate => PluginIds.EqualsCanonical(candidate.Manifest.Id, pluginId));
        if (plugin == null)
            throw AppServerErrors.InvalidParams($"Plugin '{pluginId}' was not found.");
        if (!plugin.Installed)
            return AppServerTypedResult<Contract.PluginOperationResult>.FromResult(
                BuildOperationResult(before, pluginId, "noChange", [], []));

        var pluginRoot = Path.GetFullPath(plugin.Manifest.RootPath);
        var dataPath = PluginDataPath(PluginScope(plugin));
        if (!plugin.Removable
            || plugin.SourceKind is not (PluginDiscoverySourceKind.Workspace or PluginDiscoverySourceKind.UserGlobal)
            || !IsStrictPathWithin(pluginRoot, Path.GetFullPath(Path.Combine(dataPath, "plugins"))))
            throw AppServerErrors.InvalidParams($"Plugin '{pluginId}' cannot be removed by DotCraft.");

        var change = await managedPluginRefresher.ChangeInstallationAsync(
                pluginId,
                pluginRoot,
                sharedWithPeers: plugin.SourceKind == PluginDiscoverySourceKind.UserGlobal,
                _ =>
                {
                    PluginDirectoryDeleter.Delete(pluginRoot, Path.Combine(dataPath, "tmp"));
                    return Task.CompletedTask;
                },
                EnterMutationCommit(ct))
            .ConfigureAwait(false);
        var committed = change.Outcome == PluginRuntimeMutationOutcome.Applied;
        if (committed)
        {
            try
            {
                PublishPluginRevision(dataPath);
            }
            catch (Exception exception)
            {
                logger?.LogWarning(exception, "Could not publish the removal of plugin {PluginId}", pluginId);
            }

            managedPluginRefresher.NotifyContributionsChanged(Contract.AppServerMethodNames.PluginRemove);
        }

        AdvancePluginSnapshotRevision();
        var result = BuildOperationResult(
            RefreshPluginRuntime(), pluginId, committed ? "applied" : "notApplied",
            change.AffectedPluginIds, change.Diagnostics);
        var affected = new[] { pluginId }.Concat(change.AffectedPluginIds).ToArray();
        return committed
            ? await WriteWithLifecycleNotificationsAsync(request.Message, result, affected, ct).ConfigureAwait(false)
            : await WriteWithSnapshotInvalidationAsync(request.Message, result, affected, ct).ConfigureAwait(false);
    }
}
