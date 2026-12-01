using System.Text.Json;
using DotCraft.Plugins;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed class AppServerPluginRemovalRuntime(
    AppServerManagedPluginRefresher refresher,
    IDotNetExtensionRuntimeCoordinator? dotnetRuntime,
    ILogger? logger)
{
    internal sealed record Preparation(
        bool Ready,
        IAsyncDisposable? McpSuspension,
        IReadOnlyList<string> AffectedPluginIds,
        IReadOnlyList<PluginDiagnostic> Diagnostics);

    internal sealed record Resumption(
        PluginDiscoveryResult Discovery,
        IReadOnlyList<string> AffectedPluginIds,
        IReadOnlyList<PluginDiagnostic> Diagnostics);

    public async Task<Preparation> PrepareAsync(string pluginId, string pluginRoot, CancellationToken ct)
    {
        PluginRuntimeMutationResult? quiesce = null;
        IAsyncDisposable? suspension = null;
        PluginDiagnostic? failure;
        try
        {
            quiesce = dotnetRuntime == null
                ? null
                : await dotnetRuntime.QuiesceForMutationAsync(pluginId, ct).ConfigureAwait(false);
            if (quiesce?.Outcome == PluginRuntimeMutationOutcome.NotApplied)
                return new(false, null, quiesce.AffectedPluginIds, quiesce.Diagnostics);

            suspension = await refresher.SuspendPluginMcpAsync(pluginRoot, ct).ConfigureAwait(false);
            failure = await refresher.QuiesceRootBackedContributionsAsync(pluginId, ct).ConfigureAwait(false);
            ct.ThrowIfCancellationRequested();
            if (failure == null)
                return new(true, suspension, quiesce?.AffectedPluginIds ?? [], []);
        }
        catch (Exception exception)
        {
            logger?.LogWarning(exception, "Could not stop contributions for plugin {PluginId} before removal", pluginId);
            failure = ReleaseFailed(pluginId);
        }

        var prepared = new Preparation(false, suspension, quiesce?.AffectedPluginIds ?? [], [failure]);
        var recovered = await ResumeAsync(pluginId, prepared, committed: false).ConfigureAwait(false);
        return new(false, null, recovered.AffectedPluginIds, [failure, .. recovered.Diagnostics]);
    }

    public async Task<Resumption> ResumeAsync(string pluginId, Preparation prepared, bool committed)
    {
        var diagnostics = new List<PluginDiagnostic>();
        PluginRuntimeMutationResult? mutation = null;
        PluginDiscoveryResult? discovery = null;
        try
        {
            if (prepared.McpSuspension != null)
                await prepared.McpSuspension.DisposeAsync().ConfigureAwait(false);
            if (dotnetRuntime != null)
                mutation = await dotnetRuntime.ReconcileAfterMutationAsync(pluginId).ConfigureAwait(false);
        }
        catch (Exception exception)
        {
            RecordRestoreFailure(exception);
        }

        try
        {
            if (committed)
            {
                discovery = await refresher.FinalizePluginContributionRefreshAsync(
                    Contract.AppServerMethodNames.PluginRemove, CancellationToken.None).ConfigureAwait(false);
            }
            else
            {
                await refresher.RestoreAfterRemovalFailureAsync().ConfigureAwait(false);
            }
        }
        catch (Exception exception)
        {
            RecordRestoreFailure(exception);
        }

        if (mutation != null)
            diagnostics.AddRange(mutation.Diagnostics);

        return new(discovery ?? refresher.RefreshPluginRuntime(),
            prepared.AffectedPluginIds.Concat(mutation?.AffectedPluginIds ?? [])
                .Distinct(StringComparer.OrdinalIgnoreCase).ToArray(), diagnostics);

        void RecordRestoreFailure(Exception exception)
        {
            logger?.LogWarning(exception, "Could not refresh contributions for plugin {PluginId} after removal", pluginId);
            diagnostics.Add(PluginDiagnostic.Error("PluginContributionRestoreFailed",
                "The plugin's contributions could not be refreshed.", pluginId));
        }
    }

    public static PluginDiagnostic ReleaseFailed(string pluginId) =>
        PluginDiagnostic.Error("PluginContributionQuiesceFailed",
            "The plugin could not be stopped in all workspaces that use it.", pluginId,
            parameters: new Dictionary<string, JsonElement>
            {
                ["phase"] = JsonSerializer.SerializeToElement("quiesce")
            });
}
