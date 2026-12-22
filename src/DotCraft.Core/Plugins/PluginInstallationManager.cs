using System.Runtime.ExceptionServices;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Hooks;
using DotCraft.Lsp;
using DotCraft.Mcp;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Workspaces;
using Microsoft.Extensions.Logging;

namespace DotCraft.Plugins;

public sealed class PluginInstallationManager(
    DotCraftPaths paths,
    IAppConfigMonitor configuration,
    ISessionService sessions,
    SkillsLoader? skills = null,
    HookRunner? hooks = null,
    McpClientManager? mcp = null,
    LspServerManager? lsp = null,
    IDotNetExtensionRuntimeCoordinator? dotnet = null,
    IContextPageManager? contextPages = null,
    IReadOnlyList<string>? builtInPluginSourceRoots = null,
    ILogger? logger = null,
    Func<bool>? isRuntimeRunning = null)
{
    public static readonly TimeSpan StopDeadline = TimeSpan.FromSeconds(15);

    private readonly SemaphoreSlim _gate = new(1, 1);

    internal TimeSpan StopTimeout { get; init; } = StopDeadline;

    /// <summary>Stops the plugin in this runtime, runs <paramref name="change"/> on its directory, then restores it.</summary>
    /// <remarks>If <paramref name="change"/> throws, it must leave the previous directory in place.</remarks>
    public async Task<PluginRuntimeMutationResult> ChangeAsync(
        string pluginId,
        string pluginRoot,
        Func<CancellationToken, Task> change,
        CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var operation = new Operation(pluginId, Path.GetFullPath(pluginRoot), RunsDotnet(pluginId));
            var changed = false;
            ExceptionDispatchInfo? canceled = null;
            try
            {
                if (await StopAsync(operation, cancellationToken).ConfigureAwait(false))
                {
                    await change(cancellationToken).ConfigureAwait(false);
                    changed = true;
                }
            }
            catch (OperationCanceledException exception) when (cancellationToken.IsCancellationRequested)
            {
                canceled = ExceptionDispatchInfo.Capture(exception);
            }
            catch (Exception exception)
            {
                logger?.LogWarning(exception, "Could not change the directory of plugin {PluginId}", pluginId);
                operation.Diagnostics.Add(ChangeFailed(pluginId, exception));
            }

            await RestoreAsync(operation).ConfigureAwait(false);
            canceled?.Throw();
            return new PluginRuntimeMutationResult(
                changed ? PluginRuntimeMutationOutcome.Applied : PluginRuntimeMutationOutcome.NotApplied,
                operation.AffectedPluginIds.Order(StringComparer.Ordinal).ToArray(),
                operation.Diagnostics);
        }
        finally
        {
            _gate.Release();
        }
    }

    public static PluginDiagnostic StopFailed(string pluginId) =>
        PluginDiagnostic.Error(
            "PluginContributionQuiesceFailed",
            "The plugin could not be stopped everywhere it is in use.",
            pluginId,
            parameters: new Dictionary<string, JsonElement>
            {
                ["phase"] = JsonSerializer.SerializeToElement("quiesce")
            });

    private async Task<bool> StopAsync(Operation operation, CancellationToken cancellationToken)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(StopTimeout);
        var stopping = deadline.Token;
        try
        {
            if (operation.RunsDotnet)
            {
                var stopped = await dotnet!.QuiesceForMutationAsync(
                    operation.PluginId, stopping, cleanupWaitCancellation: stopping).ConfigureAwait(false);
                operation.AffectedPluginIds.UnionWith(stopped.AffectedPluginIds);
                stopping.ThrowIfCancellationRequested();
                if (stopped.Outcome == PluginRuntimeMutationOutcome.NotApplied)
                {
                    operation.Diagnostics.AddRange(stopped.Diagnostics);
                    return false;
                }
            }

            if (hooks != null)
                operation.Suspensions.Add(
                    await hooks.SuspendPluginHooksAsync(operation.PluginRoot, stopping).ConfigureAwait(false));
            if (sessions is IThreadMcpRuntimeService threads)
                operation.Suspensions.Add(
                    await threads.SuspendPluginMcpAsync(operation.PluginRoot, stopping).ConfigureAwait(false));
            if (lsp != null)
                await StopLanguageServersAsync(operation.PluginId, stopping).ConfigureAwait(false);
            stopping.ThrowIfCancellationRequested();
            return true;
        }
        catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
        {
            logger?.LogWarning(exception, "Could not stop plugin {PluginId}", operation.PluginId);
            operation.Diagnostics.Add(StopFailed(operation.PluginId));
            return false;
        }
    }

    // Language servers have no per-plugin stop, so restart them as if the plugin were disabled.
    private async Task StopLanguageServersAsync(string pluginId, CancellationToken cancellationToken)
    {
        var plugins = configuration.Current.Plugins;
        var disabled = plugins.DisabledPlugins;
        plugins.DisabledPlugins = [.. PluginsConfigPersistence.NormalizeDisabledPluginIds(disabled), pluginId];
        try
        {
            await lsp!.InitializeAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            plugins.DisabledPlugins = disabled;
        }
    }

    private async Task RestoreAsync(Operation operation)
    {
        foreach (var suspension in operation.Suspensions)
            await TryAsync(() => suspension.DisposeAsync().AsTask()).ConfigureAwait(false);
        if (isRuntimeRunning?.Invoke() == false)
            return;

        if (dotnet != null && (operation.RunsDotnet
            || PluginManifestParser.Load(operation.PluginRoot).Manifest is not { Dotnet: null }))
        {
            await TryAsync(async () =>
            {
                var restored = await dotnet.ReconcileAfterMutationAsync(operation.PluginId).ConfigureAwait(false);
                operation.AffectedPluginIds.UnionWith(restored.AffectedPluginIds);
                operation.Diagnostics.AddRange(restored.Diagnostics);
            }).ConfigureAwait(false);
        }

        var config = configuration.Current;
        await TryAsync(() =>
        {
            PluginRuntimeConfigurator.ConfigureSkillsLoader(skills, config, paths, builtInPluginSourceRoots, logger);
            contextPages?.MarkDirty(ContextPageKeys.SkillsWildcard());
            RefreshHooks(config);
            return Task.CompletedTask;
        }).ConfigureAwait(false);
        await TryAsync(async () =>
        {
            if (mcp != null)
            {
                var servers = PluginMcpServerResolver.LoadEffectiveServers(config, paths, out var diagnostics, logger);
                PluginDiagnosticsLogger.Write(diagnostics, logger);
                await mcp.ConfigureWorkspaceAsync(servers).ConfigureAwait(false);
            }

            if (sessions is IThreadMcpRuntimeService threads)
                await threads.RefreshMcpRuntimesAsync().ConfigureAwait(false);
        }).ConfigureAwait(false);
        if (lsp != null)
            await TryAsync(() => lsp.InitializeAsync()).ConfigureAwait(false);

        async Task TryAsync(Func<Task> restore)
        {
            try
            {
                await restore().ConfigureAwait(false);
            }
            catch (Exception exception)
            {
                logger?.LogWarning(exception, "Could not restore plugin {PluginId}", operation.PluginId);
                operation.Diagnostics.Add(PluginDiagnostic.Error(
                    "PluginContributionRestoreFailed",
                    "The plugin's contributions could not be refreshed.",
                    operation.PluginId));
            }
        }
    }

    private void RefreshHooks(AppConfig config)
    {
        if (hooks == null)
            return;

        var hadToolHooks = hooks.HasToolHooks;
        hooks.ReplaceSnapshot(new HooksLoader(paths).Discover(config, paths.WorkspacePath, builtInPluginSourceRoots));
        if (hadToolHooks != hooks.HasToolHooks && sessions is IThreadAgentRefreshService agents)
            agents.InvalidateThreadAgents();
    }

    private bool RunsDotnet(string pluginId) =>
        dotnet?.Snapshot.Plugins.Any(plugin => PluginIds.EqualsCanonical(plugin.PluginId, pluginId)) == true;

    private static PluginDiagnostic ChangeFailed(string pluginId, Exception exception)
    {
        var inUse = OperatingSystem.IsWindows()
            && exception.HResult is unchecked((int)0x80070020) or unchecked((int)0x80070021);
        return PluginDiagnostic.Error(
            "PluginFilesystemCommitFailed",
            inUse ? "The plugin directory is still in use." : "The plugin directory could not be changed.",
            pluginId,
            parameters: new Dictionary<string, JsonElement>
            {
                ["reason"] = JsonSerializer.SerializeToElement(inUse ? "inUse" : "ioError")
            });
    }

    private sealed record Operation(string PluginId, string PluginRoot, bool RunsDotnet)
    {
        public List<IAsyncDisposable> Suspensions { get; } = [];

        public HashSet<string> AffectedPluginIds { get; } = new(StringComparer.OrdinalIgnoreCase);

        public List<PluginDiagnostic> Diagnostics { get; } = [];
    }
}
