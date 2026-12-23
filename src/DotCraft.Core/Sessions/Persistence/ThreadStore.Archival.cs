namespace DotCraft.Sessions;

public sealed partial class ThreadStore
{
    internal async Task<bool> SetStoredThreadStatusAsync(
        SessionThread thread, ThreadStatus status, bool requireRollout, CancellationToken ct = default)
    {
        var threadId = thread.Id;
        using var writeLock = await ThreadRolloutWriteGate.AcquireAsync(_botPath, threadId, ct);
        var path = requireRollout
            ? ResolvePersistedHistoryPath(threadId)
            : _rolloutStore.ResolveExistingPath(threadId);
        var change = new RolloutThreadStatusChangedPayload
        {
            ThreadId = threadId,
            Status = status,
            LastActiveAt = status == ThreadStatus.Active ? DateTimeOffset.UtcNow : null
        };

        if (path is not null
            && (thread.Status != status || _rolloutStore.IsArchivedPath(path) != (status == ThreadStatus.Archived)))
        {
            await _rolloutStore.CloseThreadAsync(threadId, CancellationToken.None);
            var previousOffset = new FileInfo(path).Length;
            if (RolloutCompression.IsCompressedPath(path))
            {
                var compressedPath = path;
                var compressedLength = previousOffset;
                path = RolloutCompression.MaterializeForWrite(path);
                previousOffset = new FileInfo(path).Length;
                _historyProjectionStore.UpdateRolloutPathIfCurrent(
                    threadId, compressedPath, compressedLength, path, previousOffset);
            }
            var result = await TrackPersistedAsync(
                threadId,
                () => _rolloutStore.MoveAndAppendStatusAsync(change, path, previousOffset, ct));
            _historyProjectionStore.ProjectLifecycleStatus(change, path, previousOffset, result);
        }

        thread.Status = status;
        if (change.LastActiveAt is { } lastActiveAt)
            thread.LastActiveAt = lastActiveAt;
        return path is not null;
    }
}
