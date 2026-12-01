using System.Text.Json;
using DotCraft.Plugins;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed partial class PluginRequestHandler
{
    private static readonly TimeSpan PluginRemovalDeadline = TimeSpan.FromSeconds(15);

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

        EnterMutationCommit(ct);
        var (committed, settled) = await RemovePluginAsync(
            pluginId, pluginRoot, dataPath, plugin.SourceKind == PluginDiscoverySourceKind.UserGlobal)
            .ConfigureAwait(false);

        AdvancePluginSnapshotRevision();
        var result = BuildOperationResult(
            settled.Discovery, pluginId, committed ? "applied" : "notApplied",
            settled.AffectedPluginIds, settled.Diagnostics);
        var affected = new[] { pluginId }.Concat(settled.AffectedPluginIds).ToArray();
        return committed
            ? await WriteWithLifecycleNotificationsAsync(request.Message, result, affected, ct).ConfigureAwait(false)
            : await WriteWithSnapshotInvalidationAsync(request.Message, result, affected, ct).ConfigureAwait(false);
    }

    private async Task<(bool Committed, AppServerPluginRemovalRuntime.Resumption Settled)> RemovePluginAsync(
        string pluginId, string pluginRoot, string dataPath, bool userGlobal)
    {
        using var deadline = new CancellationTokenSource(PluginRemovalDeadline);
        IAsyncDisposable? peers = null;
        if (userGlobal && quiescePluginRemovalPeers != null)
        {
            try
            {
                peers = await quiescePluginRemovalPeers(pluginId, pluginRoot, deadline.Token).ConfigureAwait(false);
            }
            catch (Exception exception)
            {
                logger?.LogWarning(exception, "Could not stop other workspaces before removing plugin {PluginId}", pluginId);
                return (false, new(RefreshPluginRuntime(), [], [AppServerPluginRemovalRuntime.ReleaseFailed(pluginId)]));
            }
        }

        await using var peerPreparation = peers;
        var runtime = new AppServerPluginRemovalRuntime(managedPluginRefresher, dotnetRuntime, logger);
        var prepared = await runtime.PrepareAsync(pluginId, pluginRoot, deadline.Token).ConfigureAwait(false);
        if (!prepared.Ready)
            return (false, new(RefreshPluginRuntime(), prepared.AffectedPluginIds, prepared.Diagnostics));

        PluginDiagnostic? filesystemFailure = null;
        var committed = false;
        try
        {
            deadline.Token.ThrowIfCancellationRequested();
            PluginDirectoryDeleter.Delete(pluginRoot, Path.Combine(dataPath, "tmp"));
            committed = true;
            PublishPluginRevision(dataPath);
        }
        catch (OperationCanceledException)
        {
            filesystemFailure = AppServerPluginRemovalRuntime.ReleaseFailed(pluginId);
        }
        catch (Exception exception)
        {
            logger?.LogWarning(exception, "Plugin {PluginId} removal failed in phase {Phase}", pluginId,
                committed ? "publishRevision" : "moveDirectory");
            if (!committed)
                filesystemFailure = CreateFilesystemRemovalFailure(pluginId, exception);
        }

        var settled = await runtime.ResumeAsync(pluginId, prepared, committed).ConfigureAwait(false);
        if (filesystemFailure != null)
            settled = settled with { Diagnostics = [filesystemFailure, .. settled.Diagnostics] };
        return (committed, settled);
    }

    private static PluginDiagnostic CreateFilesystemRemovalFailure(string pluginId, Exception exception)
    {
        var sharingConflict = OperatingSystem.IsWindows()
            && exception.HResult is unchecked((int)0x80070020) or unchecked((int)0x80070021);
        return PluginDiagnostic.Error(
            "PluginFilesystemCommitFailed",
            sharingConflict ? "The plugin directory is still in use." : "The plugin directory could not be deleted.",
            pluginId,
            parameters: new Dictionary<string, JsonElement>
            {
                ["operation"] = JsonSerializer.SerializeToElement("remove"),
                ["phase"] = JsonSerializer.SerializeToElement("delete"),
                ["reason"] = JsonSerializer.SerializeToElement(sharingConflict ? "inUse" : "ioError")
            });
    }
}
