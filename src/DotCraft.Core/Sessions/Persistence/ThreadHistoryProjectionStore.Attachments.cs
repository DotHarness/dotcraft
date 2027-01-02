using System.Text.Json;

namespace DotCraft.Sessions;

internal sealed partial class ThreadHistoryProjectionStore
{
    public Task<ThreadAttachmentPage> ListAttachmentsAsync(
        string threadId, string rolloutPath, ThreadAttachmentCursor? cursor, int limit, bool repair, CancellationToken ct) =>
        ReadRetrievalAsync(threadId, rolloutPath, repair, "attachments",
            () => QueryAttachments(threadId, cursor, limit, ct), static page => page.Data.Count, ct);

    private ThreadAttachmentPage QueryAttachments(
        string threadId, ThreadAttachmentCursor? cursor, int limit, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        using var connection = stateDatabase.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            WITH attachments AS (
                SELECT a.*, ROW_NUMBER() OVER (
                    PARTITION BY a.attachment_type, a.identity_key ORDER BY i.rollout_ordinal
                ) AS occurrence
                FROM thread_item_attachments a
                JOIN thread_items i USING (thread_id, turn_id, item_id)
                JOIN thread_turns t USING (thread_id, turn_id)
                WHERE a.thread_id = $thread AND t.completed_rollout_ordinal IS NOT NULL
                  AND (i.item_type <> $agent OR i.agent_phase = $final)
            )
            SELECT id, attachment_type, identity_key, payload, created_at
            FROM attachments
            WHERE occurrence = 1 AND ($created IS NULL OR (created_at, id) > ($created, $id))
            ORDER BY created_at, id LIMIT $limit
            """;
        command.Parameters.AddWithValue("$thread", threadId);
        command.Parameters.AddWithValue("$agent", (int)ItemType.AgentMessage);
        command.Parameters.AddWithValue("$final", AgentMessagePhases.FinalAnswer);
        command.Parameters.AddWithValue("$created", (object?)cursor?.CreatedAt ?? DBNull.Value);
        command.Parameters.AddWithValue("$id", (object?)cursor?.Id ?? DBNull.Value);
        command.Parameters.AddWithValue("$limit", limit + 1);

        using var reader = command.ExecuteReader();
        var data = new List<ThreadAttachment>(limit);
        while (reader.Read())
        {
            ct.ThrowIfCancellationRequested();
            if (data.Count == limit)
                return new(data, new(data[^1].CreatedAt, data[^1].Id));
            data.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2),
                JsonSerializer.Deserialize<JsonElement>(reader.GetString(3)), reader.GetInt64(4)));
        }
        return new(data, null);
    }
}
