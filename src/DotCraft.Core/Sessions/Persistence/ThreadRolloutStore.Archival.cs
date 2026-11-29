namespace DotCraft.Sessions;

internal sealed partial class ThreadRolloutStore
{
    public async Task<RolloutAppendResult> MoveAndAppendStatusAsync(
        RolloutThreadStatusChangedPayload change, string existingPath, long previousOffset, CancellationToken ct)
    {
        var threadId = change.ThreadId;
        var path = GetExpectedPath(threadId, archived: change.Status == ThreadStatus.Archived);
        var record = new ThreadRolloutRecord
        {
            Kind = RolloutKinds.ThreadStatusChanged,
            ThreadStatusChanged = change
        };
        ct.ThrowIfCancellationRequested();
        var moved = !string.Equals(existingPath, path, StringComparison.Ordinal);
        if (moved)
            File.Move(existingPath, path);

        try
        {
            return await AppendRecordsAsync(threadId, path, [record], CancellationToken.None);
        }
        catch
        {
            await _writer.CloseAsync(threadId, discardPending: true);
            if (new FileInfo(path).Length > previousOffset)
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.Read | FileShare.Delete);
                stream.SetLength(previousOffset);
                stream.Flush(flushToDisk: true);
            }
            if (moved)
                File.Move(path, existingPath);
            throw;
        }
    }
}
