using DotCraft.Persistence;

namespace DotCraft.Sessions;

internal sealed class PrecomputedCompactionStore(WorkspaceStateDatabase database)
{
    public string? Load(string threadId)
    {
        using var connection = database.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT payload FROM thread_precomputed_compactions WHERE thread_id = $thread_id";
        command.Parameters.AddWithValue("$thread_id", threadId);
        return (string?)command.ExecuteScalar();
    }

    public void Save(string threadId, string payload)
    {
        using var connection = database.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO thread_precomputed_compactions (thread_id, payload)
            VALUES ($thread_id, $payload)
            ON CONFLICT(thread_id) DO UPDATE SET payload = excluded.payload
            """;
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.Parameters.AddWithValue("$payload", payload);
        command.ExecuteNonQuery();
    }

    public void Delete(string threadId)
    {
        using var connection = database.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM thread_precomputed_compactions WHERE thread_id = $thread_id";
        command.Parameters.AddWithValue("$thread_id", threadId);
        command.ExecuteNonQuery();
    }
}
