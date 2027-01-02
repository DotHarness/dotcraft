using System.Security.Cryptography;
using System.Text;
using DotCraft.Persistence;
using Microsoft.Data.Sqlite;

namespace DotCraft.Sessions;

internal sealed class ThreadAttachmentStore(
    WorkspaceStateDatabase stateRuntime,
    string botPath,
    ThreadMetadataStore metadataStore,
    ThreadRolloutStore rolloutStore)
{
    public const int IndexVersion = 10;

    private readonly string _attachmentsDir = Path.Combine(Path.GetFullPath(botPath), "attachments");
    private readonly RolloutImageBlobStore _blobStore = new(botPath);
    private readonly string _workspaceRoot = Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(botPath)))!;

    public void ReplaceItemReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        string turnId,
        SessionItem item,
        ISet<string> removedPaths)
    {
        DeleteReferences(
            connection,
            transaction,
            "thread_id = $thread_id AND turn_id = $turn_id AND item_id = $item_id",
            [("$thread_id", threadId), ("$turn_id", turnId), ("$item_id", item.Id)],
            removedPaths);
        if (item.Type == ItemType.UserMessage && item.AsUserMessage is { } user)
        {
            foreach (var key in ExtractManagedKeys(user.NativeInputParts).Concat(ExtractManagedKeys(user.MaterializedInputParts)))
                InsertReference(connection, transaction, CreateReference(threadId, turnId, item.Id, key, item.CreatedAt));
            return;
        }

        foreach (var reference in RolloutImageBlobStore.ExtractBlobReferences(item))
            InsertReference(connection, transaction, CreateReference(threadId, turnId, item.Id, reference, item.CreatedAt, "image_blob"));
    }

    public void AddModelImages(
        SqliteConnection connection,
        SqliteTransaction transaction,
        ModelImageReferences images)
    {
        foreach (var reference in images.References)
        {
            if (RolloutImageBlobStore.IsBlobReference(reference))
                InsertReference(connection, transaction,
                    CreateReference(images.ThreadId, images.TurnId, null, reference, default, "model_image"));
        }
    }

    public void DeleteTurnReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        string turnId,
        ISet<string> removedPaths) =>
        DeleteReferences(connection, transaction,
            "thread_id = $thread_id AND turn_id = $turn_id AND (item_id IS NOT NULL OR kind = 'model_image')",
            [("$thread_id", threadId), ("$turn_id", turnId)], removedPaths);

    public void DeleteRemovedItemReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        string turnId,
        IReadOnlyCollection<string> retainedItemIds,
        ISet<string> removedPaths)
    {
        var parameters = new List<(string, object)> { ("$thread_id", threadId), ("$turn_id", turnId) };
        var retained = retainedItemIds.Select((id, index) =>
        {
            parameters.Add(($"$item_{index}", id));
            return $"$item_{index}";
        }).ToList();
        DeleteReferences(
            connection,
            transaction,
            "thread_id = $thread_id AND turn_id = $turn_id AND item_id IS NOT NULL"
            + (retained.Count == 0 ? string.Empty : $" AND item_id NOT IN ({string.Join(",", retained)})"),
            parameters,
            removedPaths);
    }

    public void ReplaceQueuedReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        IEnumerable<QueuedTurnInput> queuedInputs,
        ISet<string> removedPaths)
    {
        DeleteReferences(
            connection,
            transaction,
            "thread_id = $thread_id AND item_id IS NULL AND kind = 'attachment'",
            [("$thread_id", threadId)],
            removedPaths);
        foreach (var queued in queuedInputs)
        {
            foreach (var key in ExtractManagedKeys(queued.NativeInputParts).Concat(ExtractManagedKeys(queued.MaterializedInputParts)))
                InsertReference(connection, transaction, CreateReference(threadId, queued.Id, null, key, queued.CreatedAt));
        }
    }

    public void DeleteThreadReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string threadId,
        ISet<string> removedPaths) =>
        DeleteReferences(connection, transaction, "thread_id = $thread_id", [("$thread_id", threadId)], removedPaths);

    private void DeleteReferences(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string predicate,
        IReadOnlyList<(string Name, object Value)> parameters,
        ISet<string> removedPaths)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = $"DELETE FROM thread_attachments WHERE {predicate} RETURNING path";
        foreach (var (name, value) in parameters)
            command.Parameters.AddWithValue(name, value);
        using var reader = command.ExecuteReader();
        while (reader.Read())
            removedPaths.Add(ResolveAttachmentPath(reader.GetString(0)));
    }

    private static void InsertReference(
        SqliteConnection connection,
        SqliteTransaction transaction,
        ThreadAttachmentReference reference)
    {
        using var insert = connection.CreateCommand();
        insert.Transaction = transaction;
        insert.CommandText = """
            INSERT INTO thread_attachments(
                ref_id,
                path,
                thread_id,
                turn_id,
                item_id,
                kind,
                bytes,
                created_at,
                last_seen_at
            ) VALUES (
                $ref_id,
                $path,
                $thread_id,
                $turn_id,
                $item_id,
                $kind,
                $bytes,
                $created_at,
                $last_seen_at
            )
            ON CONFLICT(ref_id) DO UPDATE SET
                bytes = excluded.bytes,
                last_seen_at = excluded.last_seen_at
            """;
        insert.Parameters.AddWithValue("$ref_id", reference.RefId);
        insert.Parameters.AddWithValue("$path", reference.Key);
        insert.Parameters.AddWithValue("$thread_id", reference.ThreadId);
        insert.Parameters.AddWithValue("$turn_id", (object?)reference.TurnId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$item_id", (object?)reference.ItemId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$kind", reference.Kind);
        insert.Parameters.AddWithValue("$bytes", (object?)reference.Bytes ?? DBNull.Value);
        insert.Parameters.AddWithValue("$created_at", reference.CreatedAt.UtcDateTime.ToString("O"));
        insert.Parameters.AddWithValue("$last_seen_at", reference.LastSeenAt.UtcDateTime.ToString("O"));
        insert.ExecuteNonQuery();
    }

    public IReadOnlySet<string> LoadCandidatePaths(string threadId) => LoadPathsForThread(threadId);

    public void CleanupCandidates(IReadOnlyCollection<string> candidatePaths)
    {
        if (candidatePaths.Count > 0)
            CleanupUnreferencedPaths(candidatePaths);
    }

    public void DeferCleanup(IReadOnlyCollection<string> candidatePaths)
    {
        foreach (var path in candidatePaths)
        {
            if (!IsManagedPath(path))
                continue;
            try
            {
                if (File.Exists(path))
                    File.SetLastWriteTimeUtc(path, DateTime.UtcNow);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                System.Diagnostics.Trace.TraceWarning($"Attachment retention could not be refreshed: {ex.Message}");
            }
        }
    }

    public bool CleanupUnreferencedAttachments(TimeSpan minAge)
    {
        if (!Directory.Exists(_attachmentsDir))
            return false;

        var threshold = DateTimeOffset.UtcNow - minAge;
        var candidates = Directory.EnumerateFiles(_attachmentsDir, "*", new EnumerationOptions
            {
                RecurseSubdirectories = true,
                AttributesToSkip = FileAttributes.ReparsePoint,
                IgnoreInaccessible = true
            })
            .Where(path =>
            {
                try
                {
                    return File.GetLastWriteTimeUtc(path) <= threshold.UtcDateTime;
                }
                catch
                {
                    return false;
                }
            });
        return CleanupUnreferencedPaths(candidates);
    }

    private HashSet<string> LoadPathsForThread(string threadId)
    {
        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using var connection = stateRuntime.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT DISTINCT path FROM thread_attachments WHERE thread_id = $thread_id";
        command.Parameters.AddWithValue("$thread_id", threadId);
        using var reader = command.ExecuteReader();
        while (reader.Read())
            paths.Add(ResolveAttachmentPath(reader.GetString(0)));
        return paths;
    }

    private bool CleanupUnreferencedPaths(IEnumerable<string> paths)
    {
        var referencesVerified = false;
        foreach (var path in paths.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (!IsManagedPath(path))
                continue;

            try
            {
                if (HasAnyReference(path))
                    continue;
                if (!referencesVerified)
                {
                    if (!metadataStore.AreAttachmentProjectionsCurrent(rolloutStore.EnumerateRolloutPaths()))
                        return false;
                    referencesVerified = true;
                }
            }
            catch (Exception ex) when (ex is SqliteException or IOException or UnauthorizedAccessException)
            {
                System.Diagnostics.Trace.TraceWarning($"Attachment cleanup skipped because reference completeness is unavailable: {ex.Message}");
                return false;
            }

            try
            {
                if (File.Exists(path))
                    File.Delete(path);
                RemoveEmptyFolder(Path.GetDirectoryName(path));
            }
            catch
            {
                // Best-effort attachment cleanup must not block thread lifecycle.
            }
        }
        return true;
    }

    private void RemoveEmptyFolder(string? folder)
    {
        if (folder == null || !IsManagedPath(folder) || Directory.EnumerateFileSystemEntries(folder).Any())
            return;
        Directory.Delete(folder);
    }

    private string ResolveAttachmentPath(string key) =>
        _blobStore.TryResolveBlobPath(key, out var path) ? path : key;

    private bool HasAnyReference(string path)
    {
        using var connection = stateRuntime.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM thread_attachments WHERE path = $path LIMIT 1";
        command.Parameters.AddWithValue("$path", _blobStore.GetAttachmentKey(path));
        return command.ExecuteScalar() != null;
    }

    private IEnumerable<string> ExtractManagedKeys(IEnumerable<SessionInputPart>? parts)
    {
        if (parts == null)
            yield break;

        foreach (var part in parts)
        {
            string?[] paths = part.Type switch
            {
                "contextRef" => [part.Context?.Image?.TempPath, part.Context?.Path],
                "localImage" or "fileRef" => [part.Path],
                _ => []
            };
            foreach (var path in paths)
            {
                if (string.IsNullOrWhiteSpace(path))
                    continue;

                var fullPath = Path.GetFullPath(path, _workspaceRoot);
                if (IsManagedPath(fullPath))
                    yield return _blobStore.GetAttachmentKey(fullPath);
            }
        }
    }

    private ThreadAttachmentReference CreateReference(
        string threadId,
        string? turnId,
        string? itemId,
        string key,
        DateTimeOffset createdAt,
        string kind = "attachment")
    {
        var source = $"{threadId}\n{turnId}\n{itemId}\n{key}";
        var refId = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(source)));
        var now = DateTimeOffset.UtcNow;
        return new ThreadAttachmentReference(
            refId,
            key,
            threadId,
            turnId,
            itemId,
            kind,
            TryGetLength(ResolveAttachmentPath(key)),
            createdAt == default ? now : createdAt,
            now);
    }

    private bool IsManagedPath(string path)
    {
        try
        {
            var fullRoot = Path.GetFullPath(_attachmentsDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var fullPath = Path.GetFullPath(path);
            return fullPath.StartsWith(fullRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                || fullPath.StartsWith(fullRoot + Path.AltDirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static long? TryGetLength(string path)
    {
        try
        {
            return File.Exists(path) ? new FileInfo(path).Length : null;
        }
        catch
        {
            return null;
        }
    }

    private sealed record ThreadAttachmentReference(
        string RefId,
        string Key,
        string ThreadId,
        string? TurnId,
        string? ItemId,
        string Kind,
        long? Bytes,
        DateTimeOffset CreatedAt,
        DateTimeOffset LastSeenAt);
}
