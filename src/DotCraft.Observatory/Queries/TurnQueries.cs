using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

public sealed class TurnQueries(ClickHouseClient clickHouse)
{
    public const int PageSize = 50;

    public async Task<TurnPage> ListAsync(QueryFilter filter, string? status, DateTimeOffset? before, CancellationToken cancellationToken)
    {
        var parameters = filter.Parameters();
        parameters["limit"] = PageSize + 1;
        var conditions = filter.LogConditions();
        if (!string.IsNullOrEmpty(status))
        {
            conditions += " AND LogAttributes['status'] = {status:String}";
            parameters["status"] = status;
        }
        if (before is { } cursor)
        {
            conditions += " AND Timestamp < {before:DateTime64(9)}";
            parameters["before"] = cursor;
        }

        var rows = await clickHouse.QueryAsync<TurnRow>($"""
            WITH turns AS (
                SELECT
                    Timestamp, TraceId, ResourceAttributes, LogAttributes
                FROM otel_logs
                WHERE EventName = 'dotcraft.turn_completed' AND {conditions}
                ORDER BY Timestamp DESC
                LIMIT {"{limit:UInt32}"}
            ),
            prompts AS (
                SELECT
                    LogAttributes['gen_ai.conversation.id'] AS conversationId,
                    LogAttributes['dotcraft.turn.id'] AS turnId,
                    any(LogAttributes['prompt']) AS prompt
                FROM otel_logs_content
                WHERE EventName = 'dotcraft.user_prompt'
                    AND Timestamp >= {"{from:DateTime64(9)}"} - INTERVAL 1 DAY AND Timestamp < {"{to:DateTime64(9)}"}
                    AND (conversationId, turnId) IN (
                        SELECT LogAttributes['gen_ai.conversation.id'], LogAttributes['dotcraft.turn.id'] FROM turns
                    )
                GROUP BY conversationId, turnId
            )
            SELECT
                concat(replaceOne(toString(toDateTime64(t.Timestamp, 6)), ' ', 'T'), 'Z') AS endedAt,
                t.TraceId AS traceId,
                t.LogAttributes['dotcraft.turn.id'] AS turnId,
                t.LogAttributes['gen_ai.conversation.id'] AS conversationId,
                t.ResourceAttributes['user.name'] AS user,
                t.ResourceAttributes['host.name'] AS host,
                t.LogAttributes['gen_ai.request.model'] AS model,
                t.LogAttributes['dotcraft.agent.type'] AS agentType,
                t.LogAttributes['dotcraft.channel'] AS channel,
                t.LogAttributes['status'] AS status,
                toInt64OrZero(t.LogAttributes['duration_ms']) AS durationMs,
                toInt64OrZero(t.LogAttributes['input_tokens']) AS inputTokens,
                toInt64OrZero(t.LogAttributes['output_tokens']) AS outputTokens,
                if(mapContains(t.LogAttributes, 'cost_usd'), toFloat64OrNull(t.LogAttributes['cost_usd']), NULL) AS costUsd,
                toInt64OrZero(t.LogAttributes['tool_call_count']) AS toolCallCount,
                p.prompt AS prompt
            FROM turns AS t
            LEFT JOIN prompts AS p
                ON p.conversationId = t.LogAttributes['gen_ai.conversation.id'] AND p.turnId = t.LogAttributes['dotcraft.turn.id']
            ORDER BY t.Timestamp DESC
            SETTINGS join_use_nulls = 1
            """, parameters, cancellationToken);

        var page = rows.Take(PageSize).ToArray();
        var next = rows.Count > PageSize ? page[^1].EndedAt : null;
        return new TurnPage(page, next);
    }

    public async Task<TurnDetail?> GetAsync(string traceId, CancellationToken cancellationToken)
    {
        var parameters = new Dictionary<string, object?> { ["traceId"] = traceId };

        const string window = """
            WITH (
                SELECT (min(Start) - INTERVAL 1 MINUTE, max(End) + INTERVAL 1 MINUTE)
                FROM otel_traces_trace_id_ts WHERE TraceId = {traceId:String}
            ) AS bounds
            """;

        var spans = await clickHouse.QueryAsync<SpanRow>($"""
            {window}
            SELECT
                SpanId AS spanId,
                ParentSpanId AS parentSpanId,
                SpanName AS name,
                concat(replaceOne(toString(toDateTime64(Timestamp, 6)), ' ', 'T'), 'Z') AS startedAt,
                Duration / 1000000 AS durationMs,
                StatusCode AS status,
                SpanAttributes AS attributes,
                ResourceAttributes['user.name'] AS user
            FROM otel_traces
            WHERE TraceId = {"{traceId:String}"} AND Timestamp >= bounds.1 AND Timestamp <= bounds.2
            ORDER BY Timestamp
            """, parameters, cancellationToken);
        if (spans.Count == 0)
            return null;

        var events = await clickHouse.QueryAsync<EventRow>($"""
            {window}
            SELECT * FROM (
                SELECT concat(replaceOne(toString(toDateTime64(Timestamp, 6)), ' ', 'T'), 'Z') AS at, SpanId AS spanId, EventName AS name, LogAttributes AS attributes, 0 AS content
                FROM otel_logs
                WHERE TraceId = {"{traceId:String}"} AND Timestamp >= bounds.1 AND Timestamp <= bounds.2
                UNION ALL
                SELECT concat(replaceOne(toString(toDateTime64(Timestamp, 6)), ' ', 'T'), 'Z') AS at, SpanId AS spanId, EventName AS name, LogAttributes AS attributes, 1 AS content
                FROM otel_logs_content
                WHERE TraceId = {"{traceId:String}"} AND Timestamp >= bounds.1 AND Timestamp <= bounds.2
            )
            ORDER BY at
            """, parameters, cancellationToken);

        return new TurnDetail(traceId, spans, events);
    }
}

public sealed record TurnRow(
    string EndedAt,
    string TraceId,
    string TurnId,
    string ConversationId,
    string User,
    string Host,
    string Model,
    string AgentType,
    string Channel,
    string Status,
    long DurationMs,
    long InputTokens,
    long OutputTokens,
    double? CostUsd,
    long ToolCallCount,
    string? Prompt);

public sealed record TurnPage(IReadOnlyList<TurnRow> Items, string? NextBefore);

public sealed record SpanRow(
    string SpanId,
    string ParentSpanId,
    string Name,
    string StartedAt,
    double DurationMs,
    string Status,
    Dictionary<string, string> Attributes,
    string User);

public sealed record EventRow(string At, string SpanId, string Name, Dictionary<string, string> Attributes, int Content);

public sealed record TurnDetail(string TraceId, IReadOnlyList<SpanRow> Spans, IReadOnlyList<EventRow> Events);
