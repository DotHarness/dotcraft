using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Text.Json;
using DotCraft.Persistence;
using Microsoft.Data.Sqlite;

namespace DotCraft.Sessions;

internal sealed partial class ThreadHistoryProjectionStore(
    WorkspaceStateDatabase stateDatabase,
    ThreadAttachmentStore attachmentStore)
{
    private const int ReadBufferSize = 64 * 1024;
    private static readonly JsonSerializerOptions JsonOptions = SessionJsonOptions.Default;
    private static readonly Meter Meter = new("DotCraft.ThreadHistory");
    private static readonly Counter<long> ProjectionEvents = Meter.CreateCounter<long>("dotcraft.thread_history.projection");
    private static readonly Counter<long> RepairBytes = Meter.CreateCounter<long>("dotcraft.thread_history.repair.bytes");
    private static readonly Counter<long> RepairRecords = Meter.CreateCounter<long>("dotcraft.thread_history.repair.records");
    private static readonly Histogram<double> QueryDuration = Meter.CreateHistogram<double>("dotcraft.thread_history.query.duration", "ms");
    private static readonly Histogram<long> QueryRows = Meter.CreateHistogram<long>("dotcraft.thread_history.query.rows");

    private long _projectedBytes;

    internal long ProjectedBytes => Interlocked.Read(ref _projectedBytes);

    public Task<IReadOnlySet<string>> ProjectCommittedAsync(
        string threadId,
        string rolloutPath,
        long confirmedOffset,
        CancellationToken ct) =>
        EnsureProjectionAsync(threadId, rolloutPath, confirmedOffset, forceRebuild: false, ct);

    public async Task<ThreadHistorySnapshot> ReadSnapshotAsync(
        string threadId,
        string rolloutPath,
        bool repair,
        CancellationToken ct)
    {
        var started = Stopwatch.GetTimestamp();
        if (repair)
            await EnsureCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
        try
        {
            var result = ReadSnapshot(threadId);
            QueryRows.Record(1, new KeyValuePair<string, object?>("scope", "snapshot"));
            return result;
        }
        catch (Exception ex) when (repair && ex is JsonException or InvalidOperationException)
        {
            await RebuildCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
            return ReadSnapshot(threadId);
        }
        finally
        {
            QueryDuration.Record(Stopwatch.GetElapsedTime(started).TotalMilliseconds,
                new KeyValuePair<string, object?>("scope", "snapshot"));
        }
    }

    public async Task<ThreadHistoryPage<SessionTurn>> ListTurnsAsync(
        string threadId,
        string rolloutPath,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction,
        bool repair,
        CancellationToken ct)
    {
        var started = Stopwatch.GetTimestamp();
        if (repair)
            await EnsureCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
        try
        {
            var page = QueryTurns(threadId, cursor, limit, direction);
            QueryRows.Record(page.Data.Count, new KeyValuePair<string, object?>("scope", "turns"));
            return page;
        }
        catch (JsonException) when (repair)
        {
            await RebuildCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
            return QueryTurns(threadId, cursor, limit, direction);
        }
        finally
        {
            QueryDuration.Record(Stopwatch.GetElapsedTime(started).TotalMilliseconds,
                new KeyValuePair<string, object?>("scope", "turns"));
        }
    }

    public async Task<ThreadHistoryPage<ThreadHistoryItem>> ListItemsAsync(
        string threadId,
        string rolloutPath,
        string? turnId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction,
        bool repair,
        CancellationToken ct)
    {
        var started = Stopwatch.GetTimestamp();
        if (repair)
            await EnsureCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
        try
        {
            var page = QueryItems(threadId, turnId, cursor, limit, direction);
            QueryRows.Record(page.Data.Count, new KeyValuePair<string, object?>("scope", turnId is null ? "items" : "turn_items"));
            return page;
        }
        catch (JsonException) when (repair)
        {
            await RebuildCurrentAsync(threadId, rolloutPath, ct).ConfigureAwait(false);
            return QueryItems(threadId, turnId, cursor, limit, direction);
        }
        finally
        {
            QueryDuration.Record(Stopwatch.GetElapsedTime(started).TotalMilliseconds,
                new KeyValuePair<string, object?>("scope", turnId is null ? "items" : "turn_items"));
        }
    }

    /// <summary>
    /// Whether the committed projection already covers the rollout exactly, so it can be read without repair.
    /// </summary>
    public bool IsCurrent(string threadId, string rolloutPath)
    {
        var normalizedPath = Path.GetFullPath(rolloutPath);
        var file = new FileInfo(normalizedPath);
        if (!file.Exists)
            return false;
        var length = file.Length;
        using var connection = stateDatabase.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT s.rollout_path, s.projected_rollout_offset, t.rollout_path, t.projected_rollout_offset, t.attachment_index_version
            FROM thread_history_projection_state s
            JOIN threads t ON t.thread_id = s.thread_id
            WHERE s.thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        using var reader = command.ExecuteReader();
        return reader.Read()
            && reader.GetInt64(1) == length
            && reader.GetInt64(3) == length
            && reader.GetInt32(4) == ThreadAttachmentStore.IndexVersion
            && string.Equals(StoredRolloutPath.Resolve(connection, reader.GetString(0)), normalizedPath, StringComparison.OrdinalIgnoreCase)
            && string.Equals(StoredRolloutPath.Resolve(connection, reader.GetString(2)), normalizedPath, StringComparison.OrdinalIgnoreCase);
    }

    public bool HasCommittedProjection(string threadId, string rolloutPath)
    {
        var normalizedPath = Path.GetFullPath(rolloutPath);
        using var connection = stateDatabase.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT s.rollout_path, t.rollout_path, t.attachment_index_version
            FROM thread_history_projection_state s
            JOIN threads t ON t.thread_id = s.thread_id
            WHERE s.thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        using var reader = command.ExecuteReader();
        return reader.Read()
            && reader.GetInt32(2) == ThreadAttachmentStore.IndexVersion
            && string.Equals(StoredRolloutPath.Resolve(connection, reader.GetString(0)), normalizedPath, StringComparison.OrdinalIgnoreCase)
            && string.Equals(StoredRolloutPath.Resolve(connection, reader.GetString(1)), normalizedPath, StringComparison.OrdinalIgnoreCase);
    }

    public void UpdateRolloutPathIfCurrent(
        string threadId,
        string previousPath,
        long previousOffset,
        string newPath,
        long newOffset)
    {
        var normalizedPrevious = Path.GetFullPath(previousPath);
        var normalizedNew = Path.GetFullPath(newPath);
        using var connection = stateDatabase.OpenConnection();
        using var transaction = connection.BeginTransaction();
        var storedPrevious = StoredRolloutPath.ToStored(connection, normalizedPrevious);
        var storedNew = StoredRolloutPath.ToStored(connection, normalizedNew);

        using (var updateState = connection.CreateCommand())
        {
            updateState.Transaction = transaction;
            updateState.CommandText = """
                UPDATE thread_history_projection_state
                SET rollout_path = $new_path, projected_rollout_offset = $new_offset
                WHERE thread_id = $thread_id
                  AND rollout_path = $previous_path
                  AND projected_rollout_offset = $previous_offset
                """;
            updateState.Parameters.AddWithValue("$new_path", storedNew);
            updateState.Parameters.AddWithValue("$new_offset", newOffset);
            updateState.Parameters.AddWithValue("$thread_id", threadId);
            updateState.Parameters.AddWithValue("$previous_path", storedPrevious);
            updateState.Parameters.AddWithValue("$previous_offset", previousOffset);
            updateState.ExecuteNonQuery();
        }

        using (var updateThread = connection.CreateCommand())
        {
            updateThread.Transaction = transaction;
            updateThread.CommandText = """
                UPDATE threads
                SET rollout_path = $new_path,
                    projected_rollout_offset = CASE
                        WHEN projected_rollout_offset = $previous_offset THEN $new_offset
                        ELSE 0
                    END
                WHERE thread_id = $thread_id
                  AND rollout_path = $previous_path
                """;
            updateThread.Parameters.AddWithValue("$new_path", storedNew);
            updateThread.Parameters.AddWithValue("$new_offset", newOffset);
            updateThread.Parameters.AddWithValue("$thread_id", threadId);
            updateThread.Parameters.AddWithValue("$previous_path", storedPrevious);
            updateThread.Parameters.AddWithValue("$previous_offset", previousOffset);
            updateThread.ExecuteNonQuery();
        }

        transaction.Commit();
    }

    private async Task EnsureCurrentAsync(string threadId, string rolloutPath, CancellationToken ct)
    {
        if (RolloutCompression.IsCompressedPath(rolloutPath))
        {
            await EnsureCompressedProjectionAsync(threadId, rolloutPath, forceRebuild: false, ct).ConfigureAwait(false);
            return;
        }

        var length = new FileInfo(rolloutPath).Length;
        await EnsureProjectionAsync(threadId, rolloutPath, length, forceRebuild: false, ct).ConfigureAwait(false);
    }

    private async Task RebuildCurrentAsync(string threadId, string rolloutPath, CancellationToken ct)
    {
        if (RolloutCompression.IsCompressedPath(rolloutPath))
        {
            await EnsureCompressedProjectionAsync(threadId, rolloutPath, forceRebuild: true, ct).ConfigureAwait(false);
            return;
        }

        var length = new FileInfo(rolloutPath).Length;
        await EnsureProjectionAsync(threadId, rolloutPath, length, forceRebuild: true, ct).ConfigureAwait(false);
    }

    private async Task EnsureCompressedProjectionAsync(
        string threadId,
        string rolloutPath,
        bool forceRebuild,
        CancellationToken ct)
    {
        try
        {
            var normalizedPath = Path.GetFullPath(rolloutPath);
            var file = new FileInfo(normalizedPath);
            if (!file.Exists)
                throw new FileNotFoundException("The compressed rollout file was not found.", normalizedPath);
            var fileLength = file.Length;

            using var connection = stateDatabase.OpenConnection();
            using var transaction = connection.BeginTransaction();
            var state = LoadState(connection, transaction, threadId);
            if (!forceRebuild
                && state is not null
                && state.IndexVersion == ThreadAttachmentStore.IndexVersion
                && state.ProjectedOffset == fileLength
                && state.ThreadRowOffset == fileLength
                && string.Equals(state.RolloutPath, normalizedPath, StringComparison.OrdinalIgnoreCase)
                && string.Equals(state.ThreadRowPath, normalizedPath, StringComparison.OrdinalIgnoreCase))
            {
                transaction.Commit();
                ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "hit"));
                return;
            }

            var projector = new ThreadHistoryProjector(
                connection,
                transaction,
                attachmentStore,
                threadId,
                normalizedPath,
                snapshot: null,
                nextOrdinal: 1L);
            ClearProjection(connection, transaction, threadId, projector.RemovedAttachmentPaths);
            ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "full_rebuild"));

            long recordCount = 0;
            long logicalBytes = 0;
            await Utf8JsonlReader.ReadAsync(normalizedPath, line =>
            {
                logicalBytes += line.Length + 1;
                ApplyLine(projector, line);
                recordCount++;
            }, ct).ConfigureAwait(false);
            projector.Publish(fileLength);
            transaction.Commit();
            Interlocked.Add(ref _projectedBytes, logicalBytes);
            RepairBytes.Add(logicalBytes);
            RepairRecords.Add(recordCount);
        }
        catch (Exception ex) when (ex is IOException or JsonException or InvalidDataException or SqliteException or InvalidOperationException or NotSupportedException)
        {
            ProjectionEvents.Add(1,
                new KeyValuePair<string, object?>("outcome", "failure"),
                new KeyValuePair<string, object?>("reason", ex.GetType().Name));
            throw new ThreadHistoryUnavailableException(
                $"Persisted history for Thread '{threadId}' is unavailable.", ex);
        }
    }

    private async Task<IReadOnlySet<string>> EnsureProjectionAsync(
        string threadId,
        string rolloutPath,
        long targetOffset,
        bool forceRebuild,
        CancellationToken ct)
    {
        try
        {
            var normalizedPath = Path.GetFullPath(rolloutPath);
            var fileLength = new FileInfo(normalizedPath).Length;
            if (targetOffset < 0 || targetOffset > fileLength || !IsRecordBoundary(normalizedPath, targetOffset))
                throw new InvalidDataException("The history projection checkpoint is not a valid rollout record boundary.");

            using var connection = stateDatabase.OpenConnection();
            using var transaction = connection.BeginTransaction();
            var state = LoadState(connection, transaction, threadId);
            var rebuild = forceRebuild || state is null || state.IndexVersion != ThreadAttachmentStore.IndexVersion;
            SessionThread? snapshot = null;
            var startOffset = 0L;
            var nextOrdinal = 1L;

            if (!rebuild && state is not null)
            {
                var pathMatches = string.Equals(state.RolloutPath, normalizedPath, StringComparison.OrdinalIgnoreCase);
                var archiveMove = !pathMatches && IsArchiveMove(state.RolloutPath, normalizedPath);
                rebuild = (!pathMatches && !archiveMove)
                    || state.ProjectedOffset < 0
                    || state.ProjectedOffset > targetOffset
                    || state.NextOrdinal <= 0
                    || !IsRecordBoundary(normalizedPath, state.ProjectedOffset);
                if (!rebuild)
                {
                    try
                    {
                        snapshot = JsonSerializer.Deserialize<SessionThread>(state.SnapshotJson, JsonOptions)
                            ?? throw new JsonException("Projected Thread snapshot is empty.");
                        snapshot.WorkspacePath = stateDatabase.WorkspacePath;
                        snapshot.TurnSequenceHighWatermark = state.TurnSequenceHighWatermark;
                        snapshot.ProviderHistorySchemaVersion = state.ProviderHistorySchemaVersion;
                        startOffset = state.ProjectedOffset;
                        nextOrdinal = state.NextOrdinal;
                    }
                    catch (JsonException)
                    {
                        rebuild = true;
                        snapshot = null;
                        startOffset = 0;
                        nextOrdinal = 1;
                    }
                }
            }

            var projector = new ThreadHistoryProjector(
                connection,
                transaction,
                attachmentStore,
                threadId,
                normalizedPath,
                snapshot,
                nextOrdinal);
            if (rebuild)
            {
                ClearProjection(connection, transaction, threadId, projector.RemovedAttachmentPaths);
                ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "full_rebuild"));
            }
            else if (startOffset == targetOffset)
            {
                if (state!.ThreadRowOffset == targetOffset
                    && string.Equals(state.ThreadRowPath, normalizedPath, StringComparison.OrdinalIgnoreCase))
                {
                    if (!string.Equals(state.RolloutPath, normalizedPath, StringComparison.OrdinalIgnoreCase))
                        UpdateProjectionPath(connection, transaction, threadId, normalizedPath);
                    transaction.Commit();
                    ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "hit"));
                    return projector.RemovedAttachmentPaths;
                }

                projector.Publish(targetOffset);
                transaction.Commit();
                ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "metadata_repair"));
                return projector.RemovedAttachmentPaths;
            }
            else
            {
                ProjectionEvents.Add(1, new KeyValuePair<string, object?>("outcome", "incremental_repair"));
            }

            var recordCount = await ProjectLinesAsync(
                projector,
                normalizedPath,
                startOffset,
                targetOffset,
                ct).ConfigureAwait(false);
            projector.Publish(targetOffset);
            transaction.Commit();
            Interlocked.Add(ref _projectedBytes, targetOffset - startOffset);
            RepairBytes.Add(targetOffset - startOffset);
            RepairRecords.Add(recordCount);
            return projector.RemovedAttachmentPaths;
        }
        catch (ThreadHistoryUnavailableException)
        {
            throw;
        }
        catch (Exception ex) when (ex is IOException or JsonException or InvalidDataException or SqliteException or InvalidOperationException or NotSupportedException)
        {
            ProjectionEvents.Add(1,
                new KeyValuePair<string, object?>("outcome", "failure"),
                new KeyValuePair<string, object?>("reason", ex.GetType().Name));
            throw new ThreadHistoryUnavailableException(
                $"Persisted history for Thread '{threadId}' is unavailable.", ex);
        }
    }

    private static async Task<long> ProjectLinesAsync(
        ThreadHistoryProjector projector,
        string path,
        long startOffset,
        long endOffset,
        CancellationToken ct)
    {
        await using var stream = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete,
            ReadBufferSize,
            FileOptions.Asynchronous | FileOptions.SequentialScan);
        stream.Position = startOffset;
        var remaining = endOffset - startOffset;
        var buffer = new byte[ReadBufferSize];
        using var lineBuffer = new MemoryStream();
        long records = 0;

        while (remaining > 0)
        {
            var read = await stream.ReadAsync(
                buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), ct).ConfigureAwait(false);
            if (read == 0)
                throw new EndOfStreamException("The rollout ended before the confirmed projection offset.");
            remaining -= read;

            var segmentStart = 0;
            for (var index = 0; index < read; index++)
            {
                if (buffer[index] != (byte)'\n')
                    continue;
                lineBuffer.Write(buffer, segmentStart, index - segmentStart);
                ApplyLine(projector, lineBuffer);
                records++;
                lineBuffer.SetLength(0);
                segmentStart = index + 1;
            }
            if (segmentStart < read)
                lineBuffer.Write(buffer, segmentStart, read - segmentStart);
        }

        if (lineBuffer.Length != 0)
            throw new InvalidDataException("The confirmed projection offset ends inside a rollout record.");
        return records;
    }

    private static void ApplyLine(ThreadHistoryProjector projector, MemoryStream lineBuffer) =>
        ApplyLine(projector, lineBuffer.GetBuffer().AsSpan(0, checked((int)lineBuffer.Length)));

    private static void ApplyLine(ThreadHistoryProjector projector, ReadOnlySpan<byte> line)
    {
        if (Utf8JsonlReader.IsWhiteSpace(line))
            return;
        var kind = RolloutJsonEnvelopeReader.ReadKind(line, out var images);
        if (images is not null && kind is (RolloutKinds.ModelHistoryMessagesAppended or RolloutKinds.ContextCompacted))
            projector.ApplyModelImages(images);
        if (kind is not null && RolloutKinds.IsIgnoredByProjection(kind))
            return;
        if (kind is not null && !RolloutKinds.Domain.Contains(kind))
            throw new InvalidDataException($"Unsupported domain rollout record kind '{kind}'.");

        ThreadRolloutRecord? record;
        try
        {
            record = kind is null ? null : JsonSerializer.Deserialize<ThreadRolloutRecord>(line, JsonOptions);
        }
        catch (JsonException) when (projector.Snapshot is not null)
        {
            record = null;
        }

        if (record is null)
        {
            if (projector.Snapshot is null)
                throw new InvalidDataException("The rollout does not begin with a readable canonical Thread header.");
            System.Diagnostics.Trace.TraceWarning("Skipped a malformed rollout record after the canonical thread header.");
            return;
        }

        projector.Apply(record);
    }

    private ThreadHistorySnapshot ReadSnapshot(string threadId)
    {
        using var connection = stateDatabase.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT thread_snapshot_json, persisted_runtime_json, turn_sequence_high_watermark, provider_history_schema_version
            FROM thread_history_projection_state WHERE thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        using var reader = command.ExecuteReader();
        if (!reader.Read())
            throw new InvalidOperationException("Thread history projection state is missing.");
        var thread = JsonSerializer.Deserialize<SessionThread>(reader.GetString(0), JsonOptions)
            ?? throw new JsonException("Projected Thread snapshot is empty.");
        thread.WorkspacePath = stateDatabase.WorkspacePath;
        thread.TurnSequenceHighWatermark = reader.GetInt32(2);
        thread.ProviderHistorySchemaVersion = reader.GetInt32(3);
        var runtime = JsonSerializer.Deserialize<ThreadSummaryRuntime>(reader.GetString(1), JsonOptions)
            ?? throw new JsonException("Projected Thread runtime is empty.");
        thread.Turns = [];
        return new ThreadHistorySnapshot(thread, runtime);
    }

    private ThreadHistoryPage<SessionTurn> QueryTurns(
        string threadId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction)
    {
        using var connection = stateDatabase.OpenConnection();
        using var transaction = connection.BeginTransaction(deferred: true);
        var page = QueryTurns(connection, transaction, threadId, cursor, limit, direction);
        var revision = ReadDurableHeadInfo(connection, transaction, threadId, cursor?.SnapshotOrdinal)?.ItemsRevision;
        transaction.Commit();
        return page with { ItemsRevision = revision };
    }

    private static ThreadHistoryPage<SessionTurn> QueryTurns(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string threadId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        var cursorFilter = cursor.HasValue ? $"AND rollout_ordinal {CursorComparison(cursor, direction)} $cursor" : "";
        var order = direction == ThreadHistorySortDirection.Ascending ? "ASC" : "DESC";
        command.CommandText = $"""
            SELECT rollout_ordinal, turn_json FROM thread_turns
            WHERE thread_id = $thread_id
              {cursorFilter}
              AND rollout_ordinal <= $snapshot
            ORDER BY rollout_ordinal {order}
            LIMIT $limit
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.Parameters.AddWithValue("$cursor", cursor?.RolloutOrdinal ?? 0);
        command.Parameters.AddWithValue("$snapshot", cursor?.SnapshotOrdinal ?? long.MaxValue);
        command.Parameters.AddWithValue("$limit", limit + 1);
        using var reader = command.ExecuteReader();
        var rows = new List<(long Ordinal, SessionTurn Turn)>(limit + 1);
        while (reader.Read())
        {
            var turn = JsonSerializer.Deserialize<SessionTurn>(reader.GetString(1), JsonOptions)
                ?? throw new JsonException("Projected Turn is empty.");
            turn.Items = [];
            rows.Add((reader.GetInt64(0), turn));
        }
        return BuildPage(rows, limit, static row => row.Turn, static row => row.Ordinal, cursor?.SnapshotOrdinal);
    }

    private sealed record DurableHeadInfo(
        long NextRolloutOrdinal,
        long ProjectedRolloutOffset,
        int TurnSequenceHighWatermark,
        long HeadTurnOrdinal,
        string? HeadTurnId,
        TurnStatus? HeadTurnStatus,
        int HeadTurnItemCount)
    {
        public string ItemsRevision =>
            $"v1:{NextRolloutOrdinal}:{ProjectedRolloutOffset}:{TurnSequenceHighWatermark}:{HeadTurnOrdinal}:{HeadTurnId ?? string.Empty}:{(HeadTurnStatus.HasValue ? (int)HeadTurnStatus.Value : -1)}:{HeadTurnItemCount}";
    }

    private static DurableHeadInfo? ReadDurableHeadInfo(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string threadId,
        long? snapshotOrdinal = null)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT s.next_rollout_ordinal,
                   s.projected_rollout_offset,
                   s.turn_sequence_high_watermark,
                   t.rollout_ordinal,
                   t.turn_id,
                   t.turn_json,
                   COALESCE((SELECT COUNT(*) FROM thread_items i
                             WHERE i.thread_id = $thread_id
                               AND i.turn_id = t.turn_id
                               AND i.rollout_ordinal <= $snapshot), 0)
            FROM thread_history_projection_state s
            LEFT JOIN thread_turns t
                ON t.thread_id = s.thread_id
               AND t.rollout_ordinal = (
                   SELECT MAX(rollout_ordinal)
                   FROM thread_turns
                   WHERE thread_id = $thread_id
                     AND rollout_ordinal <= $snapshot
               )
            WHERE s.thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.Parameters.AddWithValue("$snapshot", snapshotOrdinal ?? long.MaxValue);
        using var reader = command.ExecuteReader();
        if (!reader.Read())
            return null;
        var headTurnOrdinal = reader.IsDBNull(3) ? -1L : reader.GetInt64(3);
        var headTurnId = reader.IsDBNull(4) ? null : reader.GetString(4);
        TurnStatus? headTurnStatus = null;
        if (!reader.IsDBNull(5))
        {
            var turn = JsonSerializer.Deserialize<SessionTurn>(reader.GetString(5), JsonOptions)
                ?? throw new JsonException("Projected Turn is empty.");
            headTurnStatus = turn.Status;
        }
        return new DurableHeadInfo(
            reader.GetInt64(0),
            reader.GetInt64(1),
            reader.GetInt32(2),
            headTurnOrdinal,
            headTurnId,
            headTurnStatus,
            reader.GetInt32(6));
    }

    private ThreadHistoryPage<ThreadHistoryItem> QueryItems(
        string threadId,
        string? turnId,
        ThreadHistoryCursor? cursor,
        int limit,
        ThreadHistorySortDirection direction)
    {
        using var connection = stateDatabase.OpenConnection();
        using var command = connection.CreateCommand();
        var comparison = CursorComparison(cursor, direction);
        var turnFilter = turnId is null ? "" : "AND turn_id = $turn_id";
        var cursorFilter = cursor.HasValue ? $"AND rollout_ordinal {comparison} $cursor" : "";
        var order = direction == ThreadHistorySortDirection.Ascending ? "ASC" : "DESC";
        command.CommandText = $"""
            SELECT rollout_ordinal, turn_id, item_json FROM thread_items
            WHERE thread_id = $thread_id
              {turnFilter}
              {cursorFilter}
              AND rollout_ordinal <= $snapshot
            ORDER BY rollout_ordinal {order}
            LIMIT $limit
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.Parameters.AddWithValue("$turn_id", (object?)turnId ?? DBNull.Value);
        command.Parameters.AddWithValue("$has_cursor", cursor.HasValue ? 1 : 0);
        command.Parameters.AddWithValue("$cursor", cursor?.RolloutOrdinal ?? 0);
        command.Parameters.AddWithValue("$snapshot", cursor?.SnapshotOrdinal ?? long.MaxValue);
        command.Parameters.AddWithValue("$limit", limit + 1);
        using var reader = command.ExecuteReader();
        var rows = new List<(long Ordinal, ThreadHistoryItem Item)>(limit + 1);
        while (reader.Read())
        {
            var item = JsonSerializer.Deserialize<SessionItem>(reader.GetString(2), JsonOptions)
                ?? throw new JsonException("Projected Item is empty.");
            rows.Add((reader.GetInt64(0), new ThreadHistoryItem(reader.GetString(1), item)));
        }
        return BuildPage(rows, limit, static row => row.Item, static row => row.Ordinal, cursor?.SnapshotOrdinal);
    }

    private static ThreadHistoryPage<T> BuildPage<TRow, T>(
        List<TRow> rows,
        int limit,
        Func<TRow, T> select,
        Func<TRow, long> ordinal,
        long? snapshotOrdinal = null)
    {
        var hasMore = rows.Count > limit;
        if (hasMore)
            rows.RemoveAt(rows.Count - 1);
        var data = rows.Select(select).ToList();
        ThreadHistoryCursor? next = hasMore && rows.Count > 0
            ? new ThreadHistoryCursor(ordinal(rows[^1]), SnapshotOrdinal: snapshotOrdinal)
            : null;
        ThreadHistoryCursor? backwards = rows.Count > 0
            ? new ThreadHistoryCursor(ordinal(rows[0]), Inclusive: true, SnapshotOrdinal: snapshotOrdinal)
            : null;
        return new ThreadHistoryPage<T>(data, next, backwards);
    }

    private static string CursorComparison(ThreadHistoryCursor? cursor, ThreadHistorySortDirection direction) =>
        (direction == ThreadHistorySortDirection.Ascending ? ">" : "<")
        + (cursor is { Inclusive: true } ? "=" : "");

    private static ProjectionState? LoadState(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT s.rollout_path, s.projected_rollout_offset, s.next_rollout_ordinal, s.thread_snapshot_json,
                   s.turn_sequence_high_watermark, s.provider_history_schema_version,
                   t.rollout_path, t.projected_rollout_offset, t.attachment_index_version
            FROM thread_history_projection_state s
            JOIN threads t ON t.thread_id = s.thread_id
            WHERE s.thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        using var reader = command.ExecuteReader();
        return reader.Read()
            ? new ProjectionState(
                StoredRolloutPath.Resolve(connection, reader.GetString(0)),
                reader.GetInt64(1),
                reader.GetInt64(2),
                reader.GetString(3),
                reader.GetInt32(4),
                reader.GetInt32(5),
                StoredRolloutPath.Resolve(connection, reader.GetString(6)),
                reader.GetInt64(7),
                reader.GetInt32(8))
            : null;
    }

    private void ClearProjection(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        ISet<string> removedAttachmentPaths)
    {
        attachmentStore.DeleteThreadReferences(connection, transaction, threadId, removedAttachmentPaths);
        foreach (var table in new[] { "thread_history_projection_state", "thread_turns" })
        {
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = $"DELETE FROM {table} WHERE thread_id = $thread_id";
            command.Parameters.AddWithValue("$thread_id", threadId);
            command.ExecuteNonQuery();
        }
    }

    private static void UpdateProjectionPath(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        string path)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "UPDATE thread_history_projection_state SET rollout_path = $path WHERE thread_id = $thread_id";
        command.Parameters.AddWithValue("$path", StoredRolloutPath.ToStored(connection, path));
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.ExecuteNonQuery();
    }

    private static bool IsRecordBoundary(string path, long offset)
    {
        if (offset == 0)
            return true;
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (offset > stream.Length)
            return false;
        stream.Position = offset - 1;
        return stream.ReadByte() == (byte)'\n';
    }

    private static bool IsArchiveMove(string previousPath, string currentPath)
    {
        if (!string.Equals(Path.GetFileName(previousPath), Path.GetFileName(currentPath), StringComparison.OrdinalIgnoreCase))
            return false;
        var previousParent = Path.GetFileName(Path.GetDirectoryName(previousPath));
        var currentParent = Path.GetFileName(Path.GetDirectoryName(currentPath));
        return (string.Equals(previousParent, "active", StringComparison.OrdinalIgnoreCase)
                && string.Equals(currentParent, "archived", StringComparison.OrdinalIgnoreCase))
            || (string.Equals(previousParent, "archived", StringComparison.OrdinalIgnoreCase)
                && string.Equals(currentParent, "active", StringComparison.OrdinalIgnoreCase));
    }

    private sealed record ProjectionState(
        string RolloutPath,
        long ProjectedOffset,
        long NextOrdinal,
        string SnapshotJson,
        int TurnSequenceHighWatermark,
        int ProviderHistorySchemaVersion,
        string ThreadRowPath,
        long ThreadRowOffset,
        int IndexVersion);
}
