using DotCraft.Plugins;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public sealed partial class AppServerHost
{
    private PluginRemovalPeers? _pluginRemovalPeers;

    private async Task<IAsyncDisposable?> PreparePeerPluginRemovalAsync(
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

                    var removal = new AppServerPluginRemovalRuntime(refresher,
                        _services.GetService<IDotNetExtensionRuntimeCoordinator>(), _logger);
                    var local = await removal.PrepareAsync(pluginId, pluginRoot, token);
                    if (!local.Ready)
                        throw new IOException(local.Diagnostics.FirstOrDefault()?.Message
                                              ?? "The plugin's contributions could not be stopped.");

                    prepared.TrySetResult(true);
                    await release.Task;
                    if (stopping.IsCancellationRequested)
                    {
                        await local.ReleaseSuspensionsAsync();
                        return true;
                    }

                    var settled = await removal.ResumeAsync(pluginId, local, committed: !Directory.Exists(pluginRoot));
                    BroadcastPluginSnapshotUpdated(new Contract.PluginSnapshotUpdatedNotification
                    {
                        SnapshotRevision = management.AdvanceSnapshotRevision(0),
                        PluginIds = new[] { pluginId }.Concat(settled.AffectedPluginIds)
                            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray()
                    });
                    return true;
                }, prepareLifetime.Token);
            }
            catch (Exception exception)
            {
                if (!prepared.TrySetException(exception))
                    _logger.LogWarning(exception, "Could not finish peer removal of plugin {PluginId}", pluginId);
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
