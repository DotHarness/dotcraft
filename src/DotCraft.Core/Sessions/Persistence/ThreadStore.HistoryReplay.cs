using DotCraft.Context.WorldState;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;

namespace DotCraft.Sessions;

public sealed partial class ThreadStore
{
    internal Task<ProviderHistorySnapshot> LoadProviderHistoryAsync(
        SessionThread thread,
        string currentContextWindowId,
        CancellationToken ct = default) =>
        LoadProviderHistoryAsync(thread, currentContextWindowId, retain: false, ct);

    internal Task<ProviderHistorySnapshot> LoadResidentProviderHistoryAsync(
        SessionThread thread,
        string currentContextWindowId,
        CancellationToken ct = default) =>
        LoadProviderHistoryAsync(thread, currentContextWindowId, retain: true, ct);

    private async Task<ProviderHistorySnapshot> LoadProviderHistoryAsync(
        SessionThread thread,
        string currentContextWindowId,
        bool retain,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(thread);
        if (thread.ProviderHistorySchemaVersion != ProviderHistorySchema.CurrentSchemaVersion)
        {
            throw new InvalidDataException(
                $"responses_provider_history_corrupt: Thread '{thread.Id}' uses unsupported provider history schema version {thread.ProviderHistorySchemaVersion}.");
        }

        var (records, latestCheckpointAt, _) = await ReadProviderHistoryInputsAsync(thread, retain, ct);
        var latestReplacementTimestamp = records
            .Where(static record => record.ProviderHistoryReplaced is not null)
            .Select(static record => (DateTimeOffset?)record.Timestamp)
            .LastOrDefault();
        if (latestCheckpointAt is not null
            && (!latestReplacementTimestamp.HasValue
                || latestCheckpointAt.Value > latestReplacementTimestamp.Value))
        {
            // The rollout checkpoint is authoritative. A process may have stopped after committing
            // it but before publishing the derived provider-history replacement. Returning an empty
            // snapshot makes Session Core advance the window and rebuild the provider prefix from
            // the replayed compacted history.
            return ProviderHistorySnapshot.Empty(currentContextWindowId);
        }

        var survivingTurnIds = await ReadVisibleTurnIdsAsync(
            thread,
            records
                .SelectMany(static record => new[]
                {
                    record.ProviderHistoryReplaced?.CoveredThroughTurnId,
                    record.ProviderHistoryItemsAppended?.TurnId,
                    record.ProviderHistoryAttemptAborted?.TurnId
                })
                .OfType<string>()
                .ToList(),
            ct);
        if (retain)
            TrimResidentProviderHistory(thread.Id, records, survivingTurnIds);
        return ProviderHistoryReplayer.Replay(
            thread.Id,
            currentContextWindowId,
            survivingTurnIds,
            records);
    }

    internal async Task<ProviderHistorySnapshot> LoadForkProviderHistoryAsync(
        string sourceThreadId,
        string contextWindowId,
        IReadOnlySet<string> retainedTurnIds,
        DateTimeOffset? checkpointAt,
        CancellationToken ct)
    {
        var (records, _, _) = await _rolloutStore.LoadLatestProviderHistoryInputsAsync(sourceThreadId, retainedTurnIds, ct);
        if (checkpointAt is { } at && !records.Any(record => record.Timestamp >= at
            && ProviderHistoryReplayer.IsValidReplacement(record.ProviderHistoryReplaced, sourceThreadId, retainedTurnIds)))
        {
            return ProviderHistorySnapshot.Empty(contextWindowId);
        }

        return ProviderHistoryReplayer.Replay(sourceThreadId, contextWindowId, retainedTurnIds, records);
    }

    /// <summary>
    /// Rebuilds MEAI model history from canonical rollout records.
    /// </summary>
    internal async Task<List<ChatMessage>> LoadModelHistoryAsync(
        SessionThread thread,
        string? excludedTurnId = null,
        CancellationToken ct = default) =>
        (await RebuildModelHistoryFromRolloutAsync(thread, excludedTurnId, ct)).History;

    internal async Task<List<ChatMessage>> LoadModelHistoryAfterTurnAsync(
        SessionThread thread,
        string afterTurnId,
        string? excludedTurnId,
        CancellationToken ct = default)
    {
        var rolloutPath = _rolloutStore.ResolveExistingPath(thread.Id);
        if (rolloutPath == null)
            return [];

        var turnIds = await ReadVisibleTurnIdsAsync(thread, ct);
        var start = turnIds.ToList().IndexOf(afterTurnId) + 1;
        if (start == 0)
            return [];

        var tailTurnIds = turnIds.Skip(start)
            .Where(id => !string.Equals(id, excludedTurnId, StringComparison.Ordinal))
            .ToList();
        if (tailTurnIds.Count == 0)
            return [];

        return await _rolloutReplayer.ReplayModelHistoryForTurnsAsync(
            rolloutPath,
            tailTurnIds,
            (ids, token) => ReadVisibleTurnsAsync(thread, ids, token),
            stopAtTurnId: afterTurnId,
            ct,
            thread.Id);
    }

    internal async Task<List<ChatMessage>> LoadContextMessagesSinceLatestNativeCompactionAsync(
        SessionThread thread,
        CancellationToken ct = default)
    {
        var rolloutPath = _rolloutStore.ResolveExistingPath(thread.Id);
        if (rolloutPath == null)
            return [];

        return await _rolloutReplayer.ReplayContextSinceLatestNativeCompactionAsync(
            rolloutPath,
            await ReadVisibleTurnIdsAsync(thread, ct),
            ct,
            thread.Id);
    }

    internal async Task<WorldStateSnapshot?> LoadWorldStateBaselineAsync(
        SessionThread thread,
        CancellationToken ct)
    {
        var rolloutPath = _rolloutStore.ResolveExistingPath(thread.Id);
        if (rolloutPath == null)
            return null;

        return await _rolloutReplayer.ReplayWorldStateAsync(
            rolloutPath,
            await ReadVisibleTurnIdsAsync(thread, ct),
            ct,
            thread.Id);
    }

    private async Task<(List<ChatMessage> History, bool Projected, WorldStateSnapshot? WorldState)> RebuildModelHistoryFromRolloutAsync(
        SessionThread thread,
        string? excludedTurnId,
        CancellationToken ct)
    {
        Interlocked.Increment(ref _rolloutReplayCount);
        var rolloutPath = _rolloutStore.ResolveExistingPath(thread.Id);
        IReadOnlyList<string> turnIds = rolloutPath == null
            ? thread.Turns.Select(static turn => turn.Id).ToList()
            : await ReadVisibleTurnIdsAsync(thread, ct);
        var replayed = rolloutPath == null
            ? new ModelHistoryReplayResult([], HasModelHistoryRecords: false)
            : await _rolloutReplayer.ReplayModelHistoryAsync(
                rolloutPath,
                turnIds,
                (ids, token) => ReadVisibleTurnsAsync(thread, ids, token),
                excludedTurnId,
                ct,
                thread.Id);
        foreach (var warning in replayed.Warnings ?? [])
        {
            System.Diagnostics.Trace.TraceWarning(
                string.IsNullOrWhiteSpace(warning.TurnId)
                    ? $"Rollout model-history replay warning ({warning.Code}): {warning.Message}"
                    : $"Rollout model-history replay warning for turn '{warning.TurnId}' ({warning.Code}): {warning.Message}");
        }
        IReadOnlyList<SessionTurn> fallbackTurns = replayed.HasModelHistoryRecords
            ? []
            : await ReadVisibleTurnsAsync(
                thread,
                turnIds.Where(id => !string.Equals(id, excludedTurnId, StringComparison.Ordinal)).ToList(),
                ct);
        var history = replayed.HasModelHistoryRecords
            ? replayed.Messages.ToList()
            : BuildModelVisibleHistoryFromTurns(fallbackTurns, _rolloutStore.BlobStore);
        history = MessageGrouper.NormalizeFunctionCallArguments(history).ToList();
        var projected = replayed.HasModelHistoryRecords
            ? replayed.FallbackTurnIds is { Count: > 0 }
            : fallbackTurns.Count > 0;

        return (history, projected, replayed.HasModelHistoryRecords ? replayed.WorldState : null);
    }
}
