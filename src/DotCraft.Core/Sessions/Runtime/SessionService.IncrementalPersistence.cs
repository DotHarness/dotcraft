namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    /// <summary>Appends the records of one queue change without saving the whole thread.</summary>
    private async Task PersistThreadChangesAsync(
        SessionThread thread,
        IReadOnlyList<ThreadRolloutRecord> records,
        CancellationToken ct,
        bool deleteUnreferencedAttachments = true)
    {
        if (IsPendingPermanentDeletion(thread.Id))
            return;
        if (thread.Ephemeral)
        {
            await PersistThreadWithMaterializationAsync(thread, ct);
            return;
        }

        await persistence.AppendThreadChangesAsync(thread, records, deleteUnreferencedAttachments, ct);
        SetMaterializedIfCurrent(thread, materialized: true);
    }

    /// <summary>Appends the Items of a running Turn that changed since the Turn last persisted them.</summary>
    private async Task PersistTurnItemsAsync(
        SessionThread thread,
        SessionTurn turn,
        bool materialize,
        CancellationToken ct)
    {
        if (IsPendingPermanentDeletion(thread.Id))
            return;
        if (thread.Ephemeral
            || !_runtimeRegistry.TryGetRuntime(thread.Id, out var runtime)
            || !runtime.Materialized
            || !runtime.TryGetTurn(turn.Id, out var turnRuntime))
        {
            if (materialize)
                await PersistThreadWithMaterializationAsync(thread, ct);
            else
                await PersistThreadIfMaterializedAsync(thread, ct);
            return;
        }

        var tracker = turnRuntime.PersistedItems;
        await tracker.WriteGate.WaitAsync(ct);
        try
        {
            var batch = tracker.Capture(turn);
            if (batch.Replace)
            {
                await persistence.SaveThreadAsync(thread, ct);
            }
            else if (batch.Items.Count != 0)
            {
                var records = new List<ThreadRolloutRecord>(batch.Items.Count);
                foreach (var candidate in batch.Items)
                    records.Add(RolloutChangeRecords.ItemAppended(turn.Id, candidate.Item));
                await persistence.AppendThreadChangesAsync(thread, records, deleteUnreferencedAttachments: true, ct);
            }
            tracker.Acknowledge(batch);
        }
        finally
        {
            tracker.WriteGate.Release();
        }
    }

    private async Task SaveWithRunningTurnAsync(
        SessionThread thread, Func<Task> save, CancellationToken ct)
    {
        var active = thread.Turns.LastOrDefault(static turn =>
            turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput);
        if (active is not null && _runtimeRegistry.TryGetRuntime(thread.Id, out var runtime)
            && runtime.TryGetTurn(active.Id, out var turnRuntime))
        {
            var tracker = turnRuntime.PersistedItems;
            await tracker.WriteGate.WaitAsync(ct);
            try
            {
                var batch = tracker.Capture(active);
                await save();
                tracker.Acknowledge(batch);
            }
            finally
            {
                tracker.WriteGate.Release();
            }
        }
        else
        {
            await save();
        }

        SetMaterializedIfCurrent(thread, materialized: true);
        ThreadWorkingSet.Trim(thread);
    }
}
