using DotCraft.Channels;
using DotCraft.Visualizations;
using DotCraft.Tools;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed class ThreadLifecycleCoordinator(SessionService owner)
    {
        private static readonly TimeSpan ArchiveTerminalStopTimeout = TimeSpan.FromSeconds(10);

        public async Task<SessionThread> ResumeAsync(string threadId, CancellationToken ct)
        {
            var wasLoaded = owner._runtimeRegistry.TryGetThread(threadId, out _);
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);

            if (thread.Status == ThreadStatus.Archived)
                throw new InvalidOperationException($"Thread '{threadId}' is archived and cannot be resumed.");
            owner.EnsureThreadCompositionAvailable(thread);

            if (!wasLoaded)
            {
                thread.LastActiveAt = DateTimeOffset.UtcNow;
                await owner.PersistThreadWithMaterializationAsync(thread, ct);
            }

            await owner.EnsurePerThreadAgentIfMissingAsync(thread.Id, thread, ct);

            var resumedBy = ChannelSessionScope.Current?.Channel ?? thread.OriginChannel;
            owner.GetOrCreateBroker(thread.Id).PublishThreadEvent(SessionEventType.ThreadResumed,
                new ThreadResumedPayload { Thread = thread, ResumedBy = resumedBy });
            await owner.ContributionLifecycle.ThreadResumedAsync(thread, ct);

            return thread;
        }

        public async Task<bool> ArchiveAsync(string threadId, CancellationToken ct)
        {
            var archived = false;
            await owner.WithThreadForLifecycleAsync(threadId, async (root, loaded, commandCt) =>
            {
                ThrowIfDirectSubAgentLifecycleOperation(root, "archive");
                archived = root.Status != ThreadStatus.Archived;
                await ArchiveTreeAsync(root, loaded, commandCt);
            }, ct);
            return archived;
        }

        public async Task<bool> UnarchiveAsync(string threadId, CancellationToken ct)
        {
            var restored = false;
            await owner.WithThreadForLifecycleAsync(threadId, async (root, loaded, commandCt) =>
            {
                ThrowIfDirectSubAgentLifecycleOperation(root, "unarchive");
                var subtree = await CollectSubAgentSubtreeIdsAsync(root.Id, includeClosed: false, commandCt);
                restored = await UnarchiveCoreAsync(root, loaded, commandCt);
                foreach (var id in subtree.Skip(1))
                    await owner.WithThreadForLifecycleAsync(id, UnarchiveCoreAsync, commandCt);
            }, ct);
            return restored;
        }

        public Task ArchiveSubAgentTreeForCloseAsync(string childThreadId, CancellationToken ct) =>
            owner.WithThreadForLifecycleAsync(childThreadId, (root, loaded, commandCt) =>
            {
                if (!IsSubAgentThread(root))
                    throw new InvalidOperationException($"Thread '{childThreadId}' is not a SubAgent child thread.");

                return ArchiveTreeAsync(root, loaded, commandCt);
            }, ct);

        private Task ArchiveTreeAsync(SessionThread root, bool loaded, CancellationToken ct)
        {
            var subtree = new List<(SessionThread Thread, bool Loaded)>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { root.Id };
            var interruptedTurn = false;
            return VisitBranchAsync(root, loaded, ct, archiveCt => PrepareAndCommitArchiveAsync(subtree, interruptedTurn, archiveCt));

            async Task VisitBranchAsync(
                SessionThread thread, bool threadLoaded, CancellationToken commandCt, Func<CancellationToken, Task> next)
            {
                var needsArchive = thread.Status != ThreadStatus.Archived;
                if (needsArchive)
                    interruptedTurn |= InterruptArchiveTurns(thread);
                var children = await owner.Persistence.ListSubAgentChildrenAsync(thread.Id, includeClosed: true, commandCt);
                await VisitChildrenAsync(0, commandCt);

                Task VisitChildrenAsync(int index, CancellationToken subtreeCt)
                {
                    for (; index < children.Count; index++)
                    {
                        var childId = children[index].ChildThreadId;
                        if (!seen.Add(childId))
                            continue;

                        // Hold each child's lifecycle gate through cleanup and commit of the subtree.
                        return owner.WithThreadForLifecycleAsync(childId, (childThread, childLoaded, childCt) =>
                            VisitBranchAsync(childThread, childLoaded, childCt, nextCt => VisitChildrenAsync(index + 1, nextCt)), subtreeCt);
                    }

                    if (needsArchive)
                        subtree.Add((thread, threadLoaded));
                    return next(subtreeCt);
                }
            }
        }

        public async Task DeletePermanentlyAsync(string threadId, CancellationToken ct, string? failedStartupParentId = null)
        {
            var prepared = new List<(string Id, SessionThread? Thread, ThreadManager.PermanentDeletion Deletion)>();
            try
            {
                await PrepareAsync(threadId, isRoot: true);
                if (failedStartupParentId is null)
                {
                    var subtree = await CollectSubAgentSubtreeIdsAsync(threadId, includeClosed: true, ct);
                    foreach (var childId in subtree.Skip(1))
                        await PrepareAsync(childId, isRoot: false);
                }

                while (prepared.Count != 0)
                {
                    var (id, thread, deletion) = prepared[^1];
                    await DeleteCoreAsync(id, thread, ct);
                    deletion.Complete();
                    prepared.RemoveAt(prepared.Count - 1);
                }
            }
            finally
            {
                foreach (var (id, _, deletion) in prepared)
                    owner._runtimeRegistry.ClearPendingPermanentDeletion(id, deletion);
            }

            Task PrepareAsync(string id, bool isRoot) =>
                owner.WithExistingThreadAsync(id, async (thread, _, commandCt) =>
                {
                    if (isRoot)
                    {
                        if (thread is null)
                        {
                            if (failedStartupParentId is not null)
                                return;
                            throw new ThreadNotFoundException(id);
                        }

                        var parentId = owner.Persistence.GetSubAgentParentThreadId(id)
                            ?? (IsSubAgentThread(thread) ? GetSubAgentParentThreadId(thread) : null);
                        if (failedStartupParentId is null)
                            ThrowIfDirectSubAgentLifecycleOperation(id, parentId, "delete");
                        else
                        {
                            if (!string.Equals(parentId, failedStartupParentId, StringComparison.Ordinal))
                                throw new InvalidOperationException("Failed startup cleanup requires the owning parent thread.");
                            await owner.Persistence.SetThreadSpawnEdgeStatusAsync(
                                failedStartupParentId, id, ThreadSpawnEdgeStatus.Closed, commandCt);
                        }
                    }

                    var deletion = owner._runtimeRegistry.MarkPendingPermanentDeletion(id);
                    prepared.Add((id, thread, deletion));
                }, ct, forDeletion: true);
        }

        public async Task RenameAsync(string threadId, string displayName, CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            var previous = thread.DisplayName;
            thread.DisplayName = displayName;
            await owner.PersistThreadWithMaterializationAsync(thread, ct);
            if (previous != displayName)
                owner.ThreadRenamedForBroadcast?.Invoke(thread);
        }

        private static string? GetSubAgentParentThreadId(SessionThread thread)
        {
            var sourceParent = thread.Source.SubAgent?.ParentThreadId?.Trim();
            if (!string.IsNullOrWhiteSpace(sourceParent))
                return sourceParent;
            var context = thread.ChannelContext?.Trim();
            return string.IsNullOrWhiteSpace(context) ? null : context;
        }

        private static void ThrowIfDirectSubAgentLifecycleOperation(SessionThread thread, string operation)
        {
            if (IsSubAgentThread(thread))
                ThrowIfDirectSubAgentLifecycleOperation(thread.Id, GetSubAgentParentThreadId(thread), operation);
        }

        private static void ThrowIfDirectSubAgentLifecycleOperation(string threadId, string? parentId, string operation)
        {
            if (!string.IsNullOrWhiteSpace(parentId))
                throw new InvalidOperationException(
                    $"SubAgent child thread '{threadId}' cannot be {operation}d directly; manage its parent thread '{parentId}' instead.");
        }

        private async Task<IReadOnlyList<string>> CollectSubAgentSubtreeIdsAsync(
            string rootThreadId,
            bool includeClosed,
            CancellationToken ct)
        {
            var result = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            async Task VisitAsync(string id)
            {
                ct.ThrowIfCancellationRequested();
                if (!seen.Add(id))
                    return;

                result.Add(id);
                var children = await owner.Persistence.ListSubAgentChildrenAsync(id, includeClosed, ct);
                foreach (var child in children)
                    await VisitAsync(child.ChildThreadId);
            }

            await VisitAsync(rootThreadId);
            return result;
        }

        private async Task PrepareAndCommitArchiveAsync(
            List<(SessionThread Thread, bool Loaded)> subtree, bool interruptedTurn, CancellationToken ct)
        {
            if (subtree.Count == 0)
                return;

            var agentLocks = new Queue<(ThreadRuntime? Runtime, IDisposable AgentLock)>();
            try
            {
                foreach (var (thread, _) in subtree)
                {
                    await StopThreadTerminalsForArchiveAsync(thread.Id, ct);
                    await owner.AgentFactory.ReleaseThreadToolResourcesAsync(thread.Id, ct);

                    // Keep out callers that can rebuild the MCP runtime without using the dispatcher.
                    var agentLock = await owner.AcquireThreadAgentLockAsync(thread.Id, ct);
                    owner._runtimeRegistry.TryGetRuntime(thread.Id, out var runtime);
                    agentLocks.Enqueue((runtime, agentLock));
                    owner.ClearThreadAgentCaches(thread.Id);
                    if (runtime != null)
                        await runtime.ReleaseMcpAsync();
                    owner.ForgetContextPages(thread.Id);
                }

                if (!interruptedTurn)
                {
                    foreach (var (thread, loaded) in subtree)
                        await owner.Worktrees.ReleaseOnArchiveAsync(thread, loaded, ct);
                }

                ct.ThrowIfCancellationRequested();
                foreach (var (thread, loaded) in subtree)
                {
                    var previousStatus = thread.Status;
                    if (thread.Ephemeral)
                        thread.Status = ThreadStatus.Archived;
                    else
                        await owner.Persistence.SetStoredThreadStatusAsync(
                            thread, ThreadStatus.Archived, requireRollout: !loaded || owner.IsMaterialized(thread.Id),
                            CancellationToken.None);
                    agentLocks.Dequeue().AgentLock.Dispose();

                    owner.ToolDispatchPolicyRegistry?.Remove(thread.Id);
                    owner.McpAppTransientContexts?.ClearThread(thread.Id);
                    await owner.ContributionLifecycle.ThreadArchivedAsync(thread);
                    await owner.RunSessionEndHookAsync(thread);
                    PublishThreadStatusChanged(thread.Id, previousStatus, thread.Status);
                }
            }
            finally
            {
                foreach (var (runtime, agentLock) in agentLocks)
                {
                    if (runtime is not null && runtime.Thread.Status != ThreadStatus.Archived)
                        runtime.McpRefresh = new ThreadMcpRefresh();
                    agentLock.Dispose();
                }
            }
        }

        private bool InterruptArchiveTurns(SessionThread thread)
        {
            // Do not await Turn completion here: it needs the dispatcher held by archive.
            var interruptedTurn = false;
            if (owner._runtimeRegistry.TryGetRuntime(thread.Id, out var runtime))
            {
                foreach (var turn in runtime.Turns.Values)
                {
                    interruptedTurn = true;
                    try
                    {
                        turn.Interrupt();
                    }
                    catch (AggregateException ex)
                    {
                        owner.Logger?.LogWarning(ex, "A turn cancellation callback failed while archiving thread {ThreadId}.", thread.Id);
                    }
                }
            }

            if (IsSubAgentThread(thread))
                interruptedTurn |= SubAgentSessionControl.InterruptRunningChild(thread.Id);
            return interruptedTurn;
        }

        private async Task StopThreadTerminalsForArchiveAsync(string threadId, CancellationToken ct)
        {
            if (owner.BackgroundTerminalService is not { } terminals)
                return;

            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(ArchiveTerminalStopTimeout);
            try
            {
                await terminals.CleanThreadAsync(threadId, deadline.Token).WaitAsync(deadline.Token);
                deadline.Token.ThrowIfCancellationRequested();
            }
            catch (OperationCanceledException ex) when (deadline.IsCancellationRequested)
            {
                ct.ThrowIfCancellationRequested();
                throw new TimeoutException($"Timed out stopping background terminals for thread '{threadId}'.", ex);
            }
        }

        private async Task<bool> UnarchiveCoreAsync(SessionThread thread, bool loaded, CancellationToken ct)
        {
            if (thread.Status == ThreadStatus.Active)
            {
                if (loaded || !await owner.Persistence.IsStoredThreadArchivedAsync(thread.Id, ct))
                    return false;
                thread.Status = ThreadStatus.Archived;
            }

            var previousStatus = thread.Status;
            var worktreeDetached = false;
            try
            {
                worktreeDetached = await owner.Worktrees.RestoreCheckoutAsync(thread, ct, detachIfBranchMissing: true);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                owner.Logger?.LogWarning(ex, "Could not check out the worktree of thread {ThreadId} again.", thread.Id);
            }
            if (thread.Ephemeral)
            {
                thread.Status = ThreadStatus.Active;
                thread.LastActiveAt = DateTimeOffset.UtcNow;
            }
            else
            {
                await owner.Persistence.SetStoredThreadStatusAsync(
                    thread, ThreadStatus.Active, requireRollout: !loaded || owner.IsMaterialized(thread.Id), ct);
            }
            var broadcastThread = thread;
            if (worktreeDetached)
            {
                if (loaded)
                {
                    await owner.RebuildAgentAndPersistThreadAsync(thread, ct);
                }
                else if (!thread.Ephemeral)
                {
                    var persisted = await owner.Persistence.LoadThreadWorkingSetAsync(thread.Id, ct);
                    if (persisted != null)
                    {
                        persisted.Status = ThreadStatus.Active;
                        persisted.LastActiveAt = thread.LastActiveAt;
                        persisted.Worktree = null;
                        if (persisted.Configuration != null)
                            persisted.Configuration.ExecutionWorkspaceOverride = null;
                        await owner.PersistThreadWithMaterializationAsync(persisted, ct);
                        broadcastThread = persisted;
                    }
                }
            }
            if (owner._runtimeRegistry.TryGetRuntime(thread.Id, out var runtime))
                runtime.McpRefresh = new ThreadMcpRefresh();
            PublishThreadStatusChanged(thread.Id, previousStatus, thread.Status);
            if (worktreeDetached)
                owner.ThreadUpdatedForBroadcast?.Invoke(broadcastThread);
            return true;
        }

        private async Task DeleteCoreAsync(string threadId, SessionThread? deletingThread, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime))
            {
                foreach (var turn in runtime.Thread.Turns.Where(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput))
                {
                    if (runtime.TryRemoveTurn(turn.Id, out var turnRuntime))
                    {
                        if (turnRuntime.Cancellation != null)
                            await turnRuntime.Cancellation.CancelAsync();
                        turnRuntime.Dispose();
                    }
                }
            }

            if (deletingThread != null)
            {
                if (IsSubAgentThread(deletingThread))
                    SubAgentSessionControl.InterruptRunningChild(threadId);
                await owner.RunSessionEndHookAsync(deletingThread);
                await owner.ContributionLifecycle.ThreadDeletingAsync(deletingThread, ct);
            }

            if (owner.BackgroundTerminalService != null)
                await owner.BackgroundTerminalService.DeleteThreadArtifactsAsync(threadId, ct);
            if (deletingThread != null)
                await owner.Worktrees.ReleaseOnDeleteAsync(deletingThread, ct);

            if (deletingThread?.WorkspacePath is { Length: > 0 } workspacePath)
            {
                var cleanup = ToolResultProcessor.CleanupThreadArtifacts(workspacePath, owner.DataPath, threadId);
                if (cleanup.Errors > 0)
                {
                    owner.Logger?.LogWarning(
                        "Failed to delete {Count} tool-result artifact directories for thread {ThreadId}; cleanup will be retried.",
                        cleanup.Errors,
                        threadId);
                }

                var visualizationCleanup = VisualizationAssetStore.DeleteThreadDirectory(workspacePath, owner.DataPath, threadId);
                if (visualizationCleanup.Errors > 0)
                {
                    owner.Logger?.LogWarning(
                        "Failed to delete the visualization directory for thread {ThreadId}: {Error}",
                        threadId,
                        visualizationCleanup.ErrorMessages[0]);
                }
            }

            var closeBroker = owner._runtimeRegistry.TryRemove(threadId, out var removedRuntime);
            try
            {
                // Hidden-thread deletion is delivered only to connections still subscribed at broadcast time.
                if (closeBroker)
                    await removedRuntime.DisposeAsync(closeSubscribers: false);
                await owner.AgentFactory.ReleaseThreadToolResourcesAsync(threadId, ct);

                if (deletingThread?.Ephemeral != true)
                    await owner.Persistence.DeleteThreadCascadeAsync(threadId, ct);
                closeBroker = true;

                owner.AgentFactory.ModelRequestEvents.Forget(threadId);
                owner._sessionApprovalScopes.RemoveThread(threadId);
                owner.McpAppTransientContexts?.ClearThread(threadId);
                owner.ThreadDeletedForBroadcast?.Invoke(threadId);
            }
            finally
            {
                if (closeBroker)
                    owner._runtimeRegistry.ForgetBroker(threadId);
            }
            owner.ToolDispatchPolicyRegistry?.Remove(threadId);
            owner.InvalidatePromptRequestSnapshot(threadId, "thread_deleted");
            owner.ClearContextUsageAnchor(threadId);
            owner.ForgetContextPages(threadId);
            // Strictly after the deleting observation above, so a thread-scoped contributor still sees its own thread's deletion.
            owner.ContributionLifecycle.ReleaseThreadContributions(threadId);
        }

        private void PublishThreadStatusChanged(string threadId, ThreadStatus previousStatus, ThreadStatus newStatus)
        {
            owner.GetOrCreateBroker(threadId).PublishThreadStatusChanged(previousStatus, newStatus);
            owner.ThreadStatusChangedForBroadcast?.Invoke(threadId, previousStatus, newStatus);
        }
    }
}
