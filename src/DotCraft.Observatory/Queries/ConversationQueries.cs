using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

public sealed class ConversationQueries(ClickHouseClient clickHouse)
{
    public Task<IReadOnlyList<ContentEntry>> ContentAsync(string conversationId, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ContentEntry>("""
            SELECT
                concat(replaceOne(toString(toDateTime64(Timestamp, 6)), ' ', 'T'), 'Z') AS at,
                TraceId AS traceId,
                EventName AS name,
                ResourceAttributes['user.name'] AS user,
                LogAttributes['dotcraft.turn.id'] AS turnId,
                LogAttributes AS attributes
            FROM otel_logs_content
            WHERE LogAttributes['gen_ai.conversation.id'] = {conversationId:String}
            ORDER BY Timestamp
            """, new Dictionary<string, object?> { ["conversationId"] = conversationId }, cancellationToken);
}

public sealed record ContentEntry(string At, string TraceId, string Name, string User, string TurnId, Dictionary<string, string> Attributes);
