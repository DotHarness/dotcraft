using DotCraft.Persistence;
using DotCraft.Tracing;
using DotCraft.Context.Compaction;
using DotCraft.Context.WorldState;
using System.Text.Json.Nodes;
using Microsoft.Extensions.AI;
using Microsoft.Data.Sqlite;
using DotCraft.GenerativeUi;
using DotCraft.Visualizations;
using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed record TraceSessionDeletionDescriptor(
    string SessionKey,
    string? RootThreadId,
    string BindingKind,
    string DeletionScope);

public static class SessionPersistenceDeletionScopes
{
    public const string ThreadCascade = "threadCascade";
    public const string TraceOnly = "traceOnly";
}

/// <summary>
/// Unified persistence facade for Session Core thread and tracing state.
/// ThreadStore and TraceStore remain the low-level implementations behind this facade.
/// </summary>
public sealed partial class SessionPersistenceService(
    ThreadStore threadStore,
    TraceStore? traceStore = null,
    UsageStatisticsStore? tokenUsageStore = null,
    WorkspaceStateDatabase? stateRuntime = null)
{
    internal PrecomputedCompactionStore PrecomputedCompactions { get; } = new(threadStore.StateDatabase);

    private readonly TraceStore _traceStore = traceStore ?? new TraceStore();
    private readonly UsageStatisticsStore? _tokenUsageStore = tokenUsageStore;
    private readonly WorkspaceStateDatabase _stateRuntime = stateRuntime ?? threadStore.StateDatabase;
    private readonly ResponsesContextWindowStore _responsesContextWindowStore = new(stateRuntime ?? threadStore.StateDatabase);

    public async Task SaveThreadAsync(SessionThread thread, CancellationToken ct = default)
    {
        await threadStore.SaveThreadAsync(thread, ct);
        _tokenUsageStore?.UpdateThread(thread);
    }

    internal Task CommitThreadConfigurationAsync(
        SessionThread thread, ThreadConfiguration configuration, CancellationToken ct)
        => threadStore.CommitConfigurationAsync(thread, configuration, ct);

    internal Task CommitThreadDynamicToolDeclarationsAsync(
        SessionThread thread, IReadOnlyList<ThreadDynamicToolDeclaration> declarations, CancellationToken ct)
        => threadStore.CommitDynamicToolDeclarationsAsync(thread, declarations, ct);

    internal async Task SetStoredThreadStatusAsync(
        SessionThread thread, ThreadStatus status, bool requireRollout, CancellationToken ct)
    {
        if (!await threadStore.SetStoredThreadStatusAsync(thread, status, requireRollout, ct))
            return;

        try
        {
            _tokenUsageStore?.SetThreadArchived(thread.Id, status == ThreadStatus.Archived);
        }
        catch (SqliteException ex)
        {
            System.Diagnostics.Trace.TraceWarning($"Usage statistics update failed after setting thread '{thread.Id}' to {status}: {ex.Message}");
        }
    }

    internal Task<SessionThread?> ReadThreadLifecycleMetadataAsync(
        string threadId, CancellationToken ct, bool forDeletion) =>
        threadStore.ReadThreadLifecycleMetadataAsync(threadId, ct, forDeletion);

    internal Task<bool> IsStoredThreadArchivedAsync(string threadId, CancellationToken ct) =>
        threadStore.IsStoredThreadArchivedAsync(threadId, ct);

    internal string? GetSubAgentParentThreadId(string threadId) => threadStore.GetSubAgentParentThreadId(threadId);

    internal bool ThreadExists(string threadId) => threadStore.ThreadExists(threadId);

    internal Task SaveThreadBaselineAsync(SessionThread thread, CancellationToken ct = default)
        => threadStore.SaveThreadBaselineAsync(thread, ct);

    internal Task SaveTurnAsync(SessionThread thread, SessionTurn turn, CancellationToken ct = default)
        => threadStore.SaveTurnAsync(thread, turn, ct);

    internal Task<ModelHistoryRevision> CommitTurnAsync(TurnPersistenceCommit commit, CancellationToken ct = default)
        => threadStore.CommitTurnAsync(commit, ct);

    internal Task AppendThreadChangesAsync(
        SessionThread thread,
        IReadOnlyList<ThreadRolloutRecord> records,
        bool deleteUnreferencedAttachments,
        CancellationToken ct = default)
        => threadStore.AppendThreadChangesAsync(thread, records, deleteUnreferencedAttachments, ct);

    internal WorkspaceStateDatabase StateDatabase => _stateRuntime;

    internal string DataPath => threadStore.DataPath;

    public Task<SessionThread?> LoadThreadAsync(string threadId, CancellationToken ct = default)
        => threadStore.LoadThreadAsync(threadId, ct);

    internal Task<SessionThread?> LoadThreadWorkingSetAsync(string threadId, CancellationToken ct = default)
        => threadStore.LoadThreadWorkingSetAsync(threadId, ct);

    internal Task ReloadWorkingSetAsync(SessionThread thread, CancellationToken ct = default)
        => threadStore.ReloadWorkingSetAsync(thread, ct);

    internal Task<IReadOnlyList<SessionTurn>> ReadProjectedTurnsAsync(
        string threadId,
        IReadOnlyCollection<string> turnIds,
        CancellationToken ct = default)
        => threadStore.ReadProjectedTurnsAsync(threadId, turnIds, ct);

    internal Task<SessionItem?> ReadProjectedItemAsync(
        string threadId,
        string turnId,
        string itemId,
        CancellationToken ct = default)
        => threadStore.ReadProjectedItemAsync(threadId, turnId, itemId, ct);

    internal Task<IReadOnlyList<ThreadHistoryItem>> ReadUnfinishedCommandItemsAsync(
        string threadId,
        CancellationToken ct = default)
        => threadStore.ReadUnfinishedCommandItemsAsync(threadId, ct);

    internal Task<IReadOnlyList<SessionItem>> ReadToolCallsAndResultsAsync(
        string threadId,
        string toolName,
        CancellationToken ct = default)
        => threadStore.ReadToolCallsAndResultsAsync(threadId, toolName, ct);

    internal Task<ThreadHistoryAggregates> ReadHistoryAggregatesAsync(
        string threadId,
        IReadOnlyCollection<string> excludedTurnIds,
        CancellationToken ct = default)
        => threadStore.ReadHistoryAggregatesAsync(threadId, excludedTurnIds, ct);

    internal Task<ThreadRecoveryPackage> ExportRecoveryAsync(
        string threadId,
        string workspacePath,
        CancellationToken ct = default)
        => threadStore.ExportRecoveryAsync(threadId, workspacePath, ct);

    internal Task<string> RestoreRecoveryAsync(
        string packagePath,
        string expectedThreadId,
        string workspacePath,
        CancellationToken ct = default)
        => threadStore.RestoreRecoveryAsync(packagePath, expectedThreadId, workspacePath, ct);

    public Task<ThreadHistorySnapshot> ReadThreadSnapshotAsync(
        string threadId,
        CancellationToken ct = default)
        => threadStore.ReadThreadSnapshotAsync(threadId, ct);

    public Task<ThreadHistoryPage<SessionTurn>> ListThreadTurnsAsync(
        string threadId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction,
        CancellationToken ct = default)
        => threadStore.ListThreadTurnsAsync(threadId, cursor, limit, direction, ct);

    public Task<ThreadHistoryPage<ThreadTurnSummary>> ListThreadSummariesAsync(
        string threadId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction,
        IReadOnlyList<DotCraft.Tools.ToolName> summaryTools,
        CancellationToken ct = default)
        => threadStore.ListThreadSummariesAsync(threadId, cursor, limit, direction, summaryTools, ct);

    public Task<ThreadHistoryCursor?> ResolveThreadTurnCursorAsync(
        string threadId, string turnId, CancellationToken ct = default) =>
        threadStore.ResolveThreadTurnCursorAsync(threadId, turnId, ct);

    public Task<ThreadHistoryCursor?> ResolveThreadItemCursorAsync(
        string threadId,
        string turnId,
        string itemId,
        CancellationToken ct = default)
        => threadStore.ResolveThreadItemCursorAsync(threadId, turnId, itemId, ct);

    public Task<ThreadHistoryPage<ThreadHistoryItem>> ListThreadItemsAsync(
        string threadId,
        string? turnId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction,
        CancellationToken ct = default)
        => threadStore.ListThreadItemsAsync(threadId, turnId, cursor, limit, direction, ct);

    internal Task<ThreadAttachmentPage> ListThreadAttachmentsAsync(
        string threadId, ThreadAttachmentCursor? cursor, int limit, CancellationToken ct = default) =>
        threadStore.ListThreadAttachmentsAsync(threadId, cursor, limit, ct);

    internal Task<ThreadMessageSearchPage> SearchThreadMessageOccurrencesAsync(
        string threadId,
        string searchTerm,
        ThreadMessageSearchCursor? cursor,
        int limit,
        CancellationToken ct = default)
        => threadStore.SearchThreadMessageOccurrencesAsync(threadId, searchTerm, cursor, limit, ct);

    internal Task<IReadOnlyList<ThreadHistoryItem>> ReadThreadItemsAsync(
        string threadId,
        string turnId,
        IReadOnlyList<string> itemIds,
        CancellationToken ct = default)
        => threadStore.ReadThreadItemsAsync(threadId, turnId, itemIds, ct);

    internal Task<IReadOnlyList<ThreadHistoryItem>> ReadThreadCallItemsAsync(
        string threadId, string turnId, IReadOnlyList<string> callIds, CancellationToken ct = default) =>
        threadStore.ReadThreadCallItemsAsync(threadId, turnId, callIds, ct);

    internal RolloutImageBlobStore BlobStore => threadStore.BlobStore;

    internal Task<ThreadImageContent?> ReadThreadImageAsync(
        string threadId, string turnId, string itemId, int index, CancellationToken ct = default) =>
        threadStore.ReadThreadImageAsync(threadId, turnId, itemId, index, ct);

    public Task<SessionThread?> LoadThreadFromPathAsync(string path, CancellationToken ct = default)
        => threadStore.LoadThreadFromPathAsync(path, ct);

    public Task<string?> FindThreadContentMatchAsync(string threadId, string searchTerm, CancellationToken ct = default)
        => threadStore.FindContentMatchAsync(threadId, searchTerm, ct);

    public Task<List<ThreadSummary>> LoadIndexAsync(CancellationToken ct = default)
        => threadStore.LoadIndexAsync(ct);

    internal Task<ThreadListPage> ListThreadsAsync(
        ThreadListQuery query, IReadOnlyList<ThreadSummary> liveSummaries, CancellationToken ct)
        => threadStore.ListThreadsAsync(query, liveSummaries, ct);

    internal Task PersistModelHistoryAsync(
        IReadOnlyList<ChatMessage> history,
        string threadId,
        string turnId,
        int persistedPrefixLength,
        CancellationToken ct = default)
        => threadStore.PersistModelHistoryAsync(history, threadId, turnId, persistedPrefixLength, ct);

    internal Task AppendModelHistoryAsync(
        string threadId,
        IReadOnlyList<ChatMessage> history,
        string turnId,
        CancellationToken ct = default)
        => threadStore.AppendModelHistoryAsync(threadId, history, turnId, ct);

    internal Task AppendWorldStateAsync(
        string threadId,
        string turnId,
        bool full,
        JsonObject state,
        CancellationToken ct = default)
        => threadStore.AppendWorldStateAsync(threadId, turnId, full, state, ct);

    internal Task<WorldStateSnapshot?> LoadWorldStateBaselineAsync(
        SessionThread thread,
        CancellationToken ct = default)
        => threadStore.LoadWorldStateBaselineAsync(thread, ct);

    internal Task<ForkModelHistoryMaterialization> BuildForkModelHistoryMaterializationAsync(
        SessionThread source,
        SessionThread forked,
        CancellationToken ct = default,
        string? interruptedTurnId = null,
        ChatMessage? interruption = null)
        => threadStore.BuildForkModelHistoryMaterializationAsync(source, forked, ct, interruptedTurnId, interruption);

    internal Task<List<ChatMessage>> LoadModelHistoryAsync(
        SessionThread thread,
        string? excludedTurnId,
        CancellationToken ct = default)
        => threadStore.LoadModelHistoryAsync(thread, excludedTurnId, ct);

    internal Task<ResidentModelHistoryLoad> LoadResidentModelHistoryAsync(
        SessionThread thread,
        string? excludedTurnId,
        CancellationToken ct = default)
        => threadStore.LoadResidentModelHistoryAsync(thread, excludedTurnId, ct);

    internal ModelHistoryRevision GetModelHistoryRevision(string threadId)
        => threadStore.GetModelHistoryRevision(threadId);

    internal bool HasResidentHistory(string threadId)
        => threadStore.HasResidentHistory(threadId);

    internal void ReleaseResidentHistory(string threadId)
        => threadStore.ReleaseResidentHistory(threadId);

    internal Task CloseRolloutWriterAsync(string threadId, CancellationToken ct = default)
        => threadStore.CloseRolloutWriterAsync(threadId, ct);

    public Task RollbackThreadAsync(SessionThread thread, int numTurns, CancellationToken ct = default)
        => threadStore.RollbackThreadAsync(thread, numTurns, ct);

    /// <summary>
    /// Appends an internal recovery checkpoint for the current compacted model-visible history.
    /// </summary>
    public Task AppendCompactionCheckpointAsync(
        string threadId,
        string coveredThroughTurnId,
        IReadOnlyList<ChatMessage> replacementHistory,
        string trigger,
        string mode,
        long tokensBefore,
        long tokensAfter,
        CancellationToken ct = default)
        => threadStore.AppendCompactionCheckpointAsync(
            threadId,
            coveredThroughTurnId,
            replacementHistory,
            trigger,
            mode,
            tokensBefore,
            tokensAfter,
            ct);

    public long? LoadContextUsageTokens(string threadId)
        => threadStore.LoadContextUsageTokens(threadId);

    /// <summary>
    /// Loads the persisted context-window usage token count and diagnostic metadata for a thread.
    /// </summary>
    public ContextUsagePersistenceSnapshot? LoadContextUsageSnapshot(string threadId)
        => threadStore.LoadContextUsageSnapshot(threadId);

    public ContextUsageAnchor? LoadContextUsageAnchor(string threadId)
        => threadStore.LoadContextUsageAnchor(threadId);

    public Task SaveContextUsageTokensAsync(string threadId, long tokens, CancellationToken ct = default)
        => threadStore.SaveContextUsageTokensAsync(threadId, tokens, ct);

    public Task SaveContextUsageTokensAsync(string threadId, long tokens, string? source, CancellationToken ct = default)
        => threadStore.SaveContextUsageTokensAsync(threadId, tokens, source, ct);

    public Task SaveContextUsageTokensAsync(
        string threadId,
        long tokens,
        string? source,
        bool isEstimate,
        CancellationToken ct = default)
        => threadStore.SaveContextUsageTokensAsync(threadId, tokens, source, isEstimate, ct);

    public Task SaveContextUsageAnchorAsync(string threadId, ContextUsageAnchor anchor, CancellationToken ct = default)
        => threadStore.SaveContextUsageAnchorAsync(threadId, anchor, ct);

    public Task SaveContextUsageAnchorAsync(
        string threadId,
        long displayTokens,
        ContextUsageAnchor anchor,
        string? source,
        CancellationToken ct = default)
        => threadStore.SaveContextUsageAnchorAsync(threadId, displayTokens, anchor, source, ct);

    public Task SaveContextUsageAnchorAsync(
        string threadId,
        long displayTokens,
        ContextUsageAnchor anchor,
        string? source,
        bool isEstimate,
        CancellationToken ct = default)
        => threadStore.SaveContextUsageAnchorAsync(threadId, displayTokens, anchor, source, isEstimate, ct);

    internal ResponsesContextWindowRecord GetOrCreateResponsesContextWindow(string threadId)
        => _responsesContextWindowStore.GetOrCreate(threadId);

    internal ResponsesContextWindowRecord AdvanceResponsesContextWindow(string threadId)
        => _responsesContextWindowStore.Advance(threadId);

    internal ResponsesContextWindowRecord ReconcileResponsesContextWindow(
        string threadId,
        string committedWindowId) =>
        _responsesContextWindowStore.Reconcile(threadId, committedWindowId);

    internal Task<List<ChatMessage>> LoadModelHistoryAfterTurnAsync(
        SessionThread thread,
        string afterTurnId,
        string? excludedTurnId,
        CancellationToken ct = default)
        => threadStore.LoadModelHistoryAfterTurnAsync(thread, afterTurnId, excludedTurnId, ct);

    internal Task<List<ChatMessage>> LoadContextMessagesSinceLatestNativeCompactionAsync(
        SessionThread thread,
        CancellationToken ct = default)
        => threadStore.LoadContextMessagesSinceLatestNativeCompactionAsync(thread, ct);

    internal Task<IReadOnlyList<string>> ReadVisibleTurnIdsAsync(
        SessionThread thread,
        CancellationToken ct = default)
        => threadStore.ReadVisibleTurnIdsAsync(thread, ct);

    internal Task<IReadOnlyList<SessionTurn>> ReadVisibleTurnsAsync(
        SessionThread thread,
        IReadOnlyCollection<string> turnIds,
        CancellationToken ct = default)
        => threadStore.ReadVisibleTurnsAsync(thread, turnIds, ct);

    internal Task<ProviderHistorySnapshot> LoadProviderHistoryAsync(
        SessionThread thread,
        string currentContextWindowId,
        CancellationToken ct = default)
        => threadStore.LoadProviderHistoryAsync(thread, currentContextWindowId, ct);

    internal Task<ProviderHistorySnapshot> LoadForkProviderHistoryAsync(
        string sourceThreadId,
        string contextWindowId,
        IReadOnlySet<string> retainedTurnIds,
        DateTimeOffset? checkpointAt,
        CancellationToken ct)
        => threadStore.LoadForkProviderHistoryAsync(sourceThreadId, contextWindowId, retainedTurnIds, checkpointAt, ct);

    internal Task<ProviderHistorySnapshot> LoadResidentProviderHistoryAsync(
        SessionThread thread,
        string currentContextWindowId,
        CancellationToken ct = default)
        => threadStore.LoadResidentProviderHistoryAsync(thread, currentContextWindowId, ct);

    internal Task AppendProviderHistoryItemsAsync(
        ProviderHistoryItemsAppendedPayload payload,
        CancellationToken ct = default)
        => threadStore.AppendProviderHistoryItemsAsync(payload, ct);

    internal Task ReplaceProviderHistoryAsync(
        ProviderHistoryReplacedPayload payload,
        CancellationToken ct = default)
        => threadStore.ReplaceProviderHistoryAsync(payload, ct);

    internal Task AbortProviderHistoryAttemptAsync(
        ProviderHistoryAttemptAbortedPayload payload,
        CancellationToken ct = default)
        => threadStore.AbortProviderHistoryAttemptAsync(payload, ct);

    public VisualizationWidgetStateStore VisualizationWidgetStates => threadStore.VisualizationWidgetStates;

    public GenerativeUiStateStore GenerativeUiStates => threadStore.GenerativeUiStates;

    internal ThreadReadStateStore ReadStates => threadStore.ReadStates;

    public Task<ThreadGoal?> GetThreadGoalAsync(string threadId, CancellationToken ct = default)
        => threadStore.GetThreadGoalAsync(threadId, ct);

    public Task UpsertThreadGoalAsync(ThreadGoal goal, CancellationToken ct = default)
        => threadStore.UpsertThreadGoalAsync(goal, ct);

    public Task<GoalAccountingOutcome> AccountThreadGoalUsageAsync(
        string threadId,
        string expectedGoalId,
        TokenUsageInfo usageDelta,
        long timeDeltaSeconds,
        GoalAccountingMode mode,
        CancellationToken ct = default)
        => threadStore.AccountThreadGoalUsageAsync(threadId, expectedGoalId, usageDelta, timeDeltaSeconds, mode, ct);

    public Task<bool> DeleteThreadGoalAsync(string threadId, CancellationToken ct = default)
        => threadStore.DeleteThreadGoalAsync(threadId, ct);

    public Task UpsertThreadSpawnEdgeAsync(ThreadSpawnEdge edge, CancellationToken ct = default)
        => threadStore.UpsertThreadSpawnEdgeAsync(edge, ct);

    public Task SetThreadSpawnEdgeStatusAsync(
        string parentThreadId,
        string childThreadId,
        string status,
        CancellationToken ct = default)
        => threadStore.SetThreadSpawnEdgeStatusAsync(parentThreadId, childThreadId, status, ct);

    public Task<IReadOnlyList<ThreadSpawnEdge>> ListSubAgentChildrenAsync(
        string parentThreadId,
        bool includeClosed = false,
        CancellationToken ct = default)
        => threadStore.ListSubAgentChildrenAsync(parentThreadId, includeClosed, ct);

    public Task AddSubAgentMailboxEntryAsync(SubAgentMailboxEntry entry, CancellationToken ct = default)
        => threadStore.AddSubAgentMailboxEntryAsync(entry, ct);

    public Task<IReadOnlyList<SubAgentMailboxEntry>> ListPendingSubAgentMailboxAsync(
        string rootThreadId,
        string targetAgentPath,
        CancellationToken ct = default)
        => threadStore.ListPendingSubAgentMailboxAsync(rootThreadId, targetAgentPath, ct);

    public Task MarkSubAgentMailboxDeliveredAsync(
        string rootThreadId,
        IReadOnlyList<string> entryIds,
        DateTimeOffset deliveredAt,
        CancellationToken ct = default)
        => threadStore.MarkSubAgentMailboxDeliveredAsync(rootThreadId, entryIds, deliveredAt, ct);

    public TraceSessionDeletionDescriptor DescribeSessionDeletion(string sessionKey)
        => _traceStore.DescribeSessionDeletion(sessionKey);

    public Dictionary<string, TraceSessionDeletionDescriptor> DescribeSessionDeletions(IEnumerable<string> sessionKeys)
        => _traceStore.DescribeSessionDeletions(sessionKeys);

    public Task DeleteThreadCascadeAsync(string threadId, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();

        var sessionKeys = _traceStore.GetBoundSessionKeys(threadId);
        threadStore.DeleteThread(threadId);
        DeleteThreadTracing(threadId, sessionKeys);
        return Task.CompletedTask;
    }

    public async Task<bool> DeleteTraceSessionAsync(
        string sessionKey,
        Func<string, CancellationToken, Task>? deleteThreadAsync = null,
        CancellationToken ct = default)
    {
        if (_traceStore.GetSession(sessionKey) is null)
            return false;

        var descriptor = DescribeSessionDeletion(sessionKey);
        if (descriptor.DeletionScope == SessionPersistenceDeletionScopes.ThreadCascade
            && descriptor.RootThreadId is { } threadId)
        {
            await DeleteBoundThreadAsync(threadId, deleteThreadAsync, ct);
            return true;
        }

        ct.ThrowIfCancellationRequested();
        return _traceStore.DeleteStandaloneSession(sessionKey);
    }

    public async Task DeleteAllTraceSessionsAsync(
        Func<string, CancellationToken, Task>? deleteThreadAsync = null,
        CancellationToken ct = default)
    {
        var sessionKeys = _traceStore.GetSessions().Select(session => session.SessionKey);
        var descriptors = DescribeSessionDeletions(sessionKeys).Values;
        var boundThreadIds = descriptors
            .Where(d => d.DeletionScope == SessionPersistenceDeletionScopes.ThreadCascade)
            .Select(d => d.RootThreadId!)
            .ToHashSet(StringComparer.Ordinal);
        var targets = boundThreadIds
            .Where(id => deleteThreadAsync is null || !HasSelectedAncestor(id))
            .ToArray();

        foreach (var threadId in targets)
            await DeleteBoundThreadAsync(threadId, deleteThreadAsync, ct);

        foreach (var descriptor in descriptors.Where(d => d.DeletionScope == SessionPersistenceDeletionScopes.TraceOnly))
        {
            ct.ThrowIfCancellationRequested();
            _traceStore.DeleteStandaloneSession(descriptor.SessionKey);
        }

        bool HasSelectedAncestor(string threadId)
        {
            if (boundThreadIds.Count < 2)
                return false;

            var seen = new HashSet<string>(StringComparer.Ordinal) { threadId };
            var covered = false;
            while (GetSubAgentParentThreadId(threadId) is { } parentId)
            {
                if (!seen.Add(parentId))
                    return false;

                covered |= boundThreadIds.Contains(parentId);
                threadId = parentId;
            }

            return covered;
        }
    }

    private async Task DeleteBoundThreadAsync(
        string threadId, Func<string, CancellationToken, Task>? deleteThreadAsync, CancellationToken ct)
    {
        if (deleteThreadAsync is null)
        {
            await DeleteThreadCascadeAsync(threadId, ct);
            return;
        }

        try
        {
            await deleteThreadAsync(threadId, ct);
        }
        catch (ThreadNotFoundException ex) when (ex.ThreadId == threadId)
        {
            ct.ThrowIfCancellationRequested();
            DeleteThreadTracing(threadId, _traceStore.GetBoundSessionKeys(threadId));
        }
    }

    private void DeleteThreadTracing(string threadId, IReadOnlyList<string> sessionKeys)
    {
        foreach (var sessionKey in sessionKeys)
            _traceStore.ClearSession(sessionKey);

        _tokenUsageStore?.DeleteThread(threadId);
    }

    /// <summary>
    /// Runs lightweight database maintenance after bulk state deletion.
    /// </summary>
    public bool CompactStateIfWorthwhile(bool force = false)
    {
        try
        {
            return _stateRuntime.CompactIfWorthwhile(force);
        }
        catch
        {
            return false;
        }
    }

}
