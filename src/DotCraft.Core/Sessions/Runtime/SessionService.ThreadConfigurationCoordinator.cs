using DotCraft.Memory;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed class ThreadConfigurationCoordinator(SessionService owner)
    {
        public async Task SetModeAsync(string threadId, string mode, CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            using (await owner.AcquireThreadAgentLockAsync(threadId, ct))
            {
                await owner.CommitThreadModeAsync(thread, mode, ct);
            }
        }

        public async Task UpdateAsync(string threadId, ThreadConfiguration config, CancellationToken ct)
        {
            MemoryScopes.ValidateAttachments(config.MemoryStores);
            MemoryScopes.ValidateShared(config.SharedMemory);
            ThreadAutoCompactWindow.Validate(config.AutoCompactWindow);
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (thread.Composition != null)
                ValidateExplicitThreadConfiguration(config);
            using (await owner.AcquireThreadAgentLockAsync(threadId, ct))
            {
                var previous = thread.Configuration;
                thread.Configuration = ThreadWorkspaceResolver.Apply(
                    thread.WorkspacePath,
                    config,
                    config.Cwd,
                    config.RuntimeWorkspaceRoots);
                if (previous?.SubAgentModelCatalogSnapshot is { } modelCatalogSnapshot)
                    thread.Configuration.SubAgentModelCatalogSnapshot = SubAgentModelCatalogSnapshots.Clone(modelCatalogSnapshot);
                thread.Configuration.SubAgentRoleInstructions = previous?.SubAgentRoleInstructions;
                thread.Configuration.MemoryScope = previous?.MemoryScope;
                thread.Configuration.MemoryStores ??= previous?.MemoryStores;
                thread.Configuration.SharedMemory = previous?.SharedMemory is { Own: true } own ? own : config.SharedMemory ?? previous?.SharedMemory;
                thread.Configuration.MemoryEnabled = previous?.MemoryEnabled;
                thread.Configuration.MemoryPersonal = previous?.MemoryPersonal;
                ThreadAutoCompactWindow.ResetOnModelChange(previous, thread.Configuration,
                    owner._appConfigMonitor?.Current ?? owner.AgentFactory.RuntimeContext.Config);
                owner.SetThreadAgent(threadId, await owner.BuildAgentForThreadAsync(thread, ct));
                await owner.PersistThreadWithMaterializationAsync(thread, ct);
                owner.ThreadUpdatedForBroadcast?.Invoke(thread);
            }

            owner.SettlePendingApprovals(thread);
            await owner.ReleaseRetiredThreadToolResourcesIfIdleAsync(thread, ct);
        }

        public async Task<SessionThread> UpdateWorkspaceAsync(
            string threadId,
            string? cwd,
            IReadOnlyList<string>? runtimeWorkspaceRoots,
            CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (cwd == null && runtimeWorkspaceRoots == null)
                return thread;

            using (await owner.AcquireThreadAgentLockAsync(threadId, ct))
            {
                var previousCwd = thread.Configuration?.Cwd;
                var previousRoots = thread.Configuration?.RuntimeWorkspaceRoots;
                thread.Configuration = ThreadWorkspaceResolver.Apply(
                    thread.WorkspacePath,
                    thread.Configuration,
                    cwd,
                    runtimeWorkspaceRoots);

                if (string.Equals(previousCwd, thread.Configuration.Cwd, PathComparison)
                    && RootsEqual(previousRoots, thread.Configuration.RuntimeWorkspaceRoots))
                {
                    return thread;
                }

                owner.SetThreadAgent(threadId, await owner.BuildAgentForThreadAsync(thread, ct));
                await owner.PersistThreadWithMaterializationAsync(thread, ct);
                owner.ThreadUpdatedForBroadcast?.Invoke(thread);
            }

            await owner.ReleaseRetiredThreadToolResourcesIfIdleAsync(thread, ct);
            return thread;
        }

        public async Task RefreshAgentAsync(string threadId, CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            using (await owner.AcquireThreadAgentLockAsync(threadId, ct))
                owner.SetThreadAgent(threadId, await owner.BuildAgentForThreadAsync(thread, ct));
        }

        public void InvalidateAgents()
        {
            owner._forcePerThreadAgents = true;
            owner.ClearAllThreadAgentCaches();
        }
    }

    private static StringComparison PathComparison =>
        OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    private static bool RootsEqual(IReadOnlyList<string>? left, IReadOnlyList<string>? right)
    {
        if (ReferenceEquals(left, right))
            return true;
        if (left == null || right == null || left.Count != right.Count)
            return false;
        for (var i = 0; i < left.Count; i++)
        {
            if (!string.Equals(left[i], right[i], PathComparison))
                return false;
        }

        return true;
    }
}
