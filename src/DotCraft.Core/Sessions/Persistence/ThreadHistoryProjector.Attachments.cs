using System.Text.Json;

namespace DotCraft.Sessions;

internal sealed partial class ThreadHistoryProjector
{
    private void ProjectItemAttachments(string turnId, SessionItem item, bool replacing)
    {
        var links = item.Payload switch
        {
            UserMessagePayload { TriggerKind: null or "" } user => PullRequestEvidence.Links(user.Text),
            AgentMessagePayload { Phase: null or AgentMessagePhases.FinalAnswer } agent => PullRequestEvidence.Links(agent.Text),
            CommandExecutionPayload { Status: "completed", ExitCode: 0, CallId.Length: > 0 } execution
                when IsPullCreation(turnId, execution.CallId) => PullRequestEvidence.Links(execution.AggregatedOutput, firstOnly: true),
            ToolResultPayload { ToolName: "Exec", Success: true, CallId.Length: > 0 } result
                when IsPullCreation(turnId, result.CallId) => PullRequestEvidence.CreationLinks(result),
            _ => null
        };
        if (links is null && !replacing) return;

        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.Parameters.AddWithValue("$thread", threadId);
        command.Parameters.AddWithValue("$turn", turnId);
        command.Parameters.AddWithValue("$item", item.Id);
        if (replacing)
        {
            command.CommandText = """
                DELETE FROM thread_item_attachments
                WHERE thread_id = $thread AND turn_id = $turn AND item_id = $item
                  AND attachment_type = 'pull_request'
                  AND identity_key NOT IN (SELECT value FROM json_each($keys))
                """;
            command.Parameters.AddWithValue("$keys", links is null ? "[]" : JsonSerializer.Serialize(links.Keys));
            command.ExecuteNonQuery();
        }
        if (links is null) return;

        command.CommandText = """
            INSERT INTO thread_item_attachments(id, thread_id, turn_id, item_id, attachment_type, identity_key, payload, created_at)
            VALUES ($id, $thread, $turn, $item, 'pull_request', $key, $payload, $created)
            ON CONFLICT(thread_id, turn_id, item_id, attachment_type, identity_key)
            DO UPDATE SET payload = excluded.payload
            """;
        command.Parameters.AddWithValue("$created", item.CreatedAt.ToUnixTimeSeconds());
        var id = command.Parameters.Add("$id", Microsoft.Data.Sqlite.SqliteType.Text);
        var key = command.Parameters.Add("$key", Microsoft.Data.Sqlite.SqliteType.Text);
        var payload = command.Parameters.Add("$payload", Microsoft.Data.Sqlite.SqliteType.Text);
        foreach (var (identity, url) in links)
        {
            id.Value = Guid.CreateVersion7().ToString();
            key.Value = identity;
            payload.Value = JsonSerializer.Serialize(new { url });
            command.ExecuteNonQuery();
        }
    }

    private bool IsPullCreation(string turnId, string callId)
    {
        using var read = connection.CreateCommand();
        read.Transaction = transaction;
        read.CommandText = """
            SELECT 1 FROM thread_items
            WHERE thread_id = $thread AND turn_id = $turn AND summary_call_id = $call
              AND (summary_kind & $creation) <> 0 LIMIT 1
            """;
        read.Parameters.AddWithValue("$thread", threadId);
        read.Parameters.AddWithValue("$turn", turnId);
        read.Parameters.AddWithValue("$call", callId);
        read.Parameters.AddWithValue("$creation", (int)ThreadSummaryKind.PullCreation);
        return read.ExecuteScalar() is not null;
    }
}
