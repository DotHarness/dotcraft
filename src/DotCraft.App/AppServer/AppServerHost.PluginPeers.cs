using DotCraft.Plugins;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public sealed partial class AppServerHost
{
    private const string PeerChangeSource = "plugin/peerChange";

    private PluginInstallationPeers? _pluginPeers;

    private async Task<IAsyncDisposable?> HoldPluginForPeerAsync(
        string pluginId, string pluginRoot, CancellationToken stopping, CancellationToken ct)
    {
        using var prepareLifetime = CancellationTokenSource.CreateLinkedTokenSource(stopping, ct);
        var management = _services.GetRequiredService<AppServerPluginManagementState>();
        var prepared = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var operation = RunPreparationAsync();
        try
        {
            return await prepared.Task.WaitAsync(prepareLifetime.Token)
                ? new PeerPluginPreparation(release, operation)
                : null;
        }
        catch
        {
            release.TrySetResult();
            throw;
        }

        async Task RunPreparationAsync()
        {
            try
            {
                await management.RunMutationAsync(async token =>
                {
                    var refresher = CreateManagedPluginRefresher();
                    var installation = PluginInstallationPath.Normalize(pluginRoot);
                    var matching = refresher.RefreshPluginRuntime().Plugins.Any(plugin =>
                        plugin.Installed
                        && PluginIds.EqualsCanonical(plugin.Manifest.Id, pluginId)
                        && PluginInstallationPath.Comparer.Equals(
                            installation, PluginInstallationPath.Normalize(plugin.Manifest.RootPath)));

                    if (!matching)
                    {
                        prepared.TrySetResult(false);
                        return false;
                    }

                    var change = await _services.GetRequiredService<PluginInstallationManager>().ChangeAsync(
                        pluginId,
                        pluginRoot,
                        async _ =>
                        {
                            prepared.TrySetResult(true);
                            await release.Task;
                        },
                        token);
                    if (change.Outcome == PluginRuntimeMutationOutcome.NotApplied)
                        throw new IOException(change.Diagnostics.FirstOrDefault()?.Message
                                              ?? "The plugin's contributions could not be stopped.");
                    if (stopping.IsCancellationRequested)
                        return true;

                    refresher.NotifyContributionsChanged(PeerChangeSource);
                    BroadcastPluginSnapshotUpdated(new Contract.PluginSnapshotUpdatedNotification
                    {
                        SnapshotRevision = management.AdvanceSnapshotRevision(0),
                        PluginIds = new[] { pluginId }.Concat(change.AffectedPluginIds)
                            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray()
                    });
                    return true;
                }, prepareLifetime.Token);
            }
            catch (Exception exception)
            {
                if (!prepared.TrySetException(exception))
                    _logger.LogWarning(exception, "Could not finish a peer change of plugin {PluginId}", pluginId);
            }
        }
    }

    private sealed class PeerPluginPreparation(TaskCompletionSource release, Task operation) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            release.TrySetResult();
            await operation;
        }
    }
}
