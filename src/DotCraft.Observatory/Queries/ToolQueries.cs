using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

// Tool stats read execute_tool spans: dotcraft.tool_result lives in the shorter-lived content table.
public sealed class ToolQueries(ClickHouseClient clickHouse)
{
    internal const string Failed =
        "(StatusCode = 'Error' AND SpanAttributes['error.type'] NOT IN ('tool_approval_rejected', 'tool_cancelled'))";

    public Task<IReadOnlyList<ToolStatsRow>> ListAsync(QueryFilter filter, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ToolStatsRow>($"""
            WITH decisions AS (
                SELECT
                    LogAttributes['gen_ai.conversation.id'] AS conversationId,
                    LogAttributes['call_id'] AS callId,
                    max(LogAttributes['source'] = 'user') AS wasAsked,
                    max(LogAttributes['decision'] = 'denied') AS wasDenied
                FROM otel_logs
                WHERE EventName = 'dotcraft.tool_decision' AND {filter.LogConditions()}
                GROUP BY conversationId, callId
            )
            SELECT
                SpanAttributes['gen_ai.tool.name'] AS tool,
                SpanAttributes['dotcraft.tool.source'] AS source,
                count() AS calls,
                countIf({Failed}) AS failures,
                quantile(0.5)(Duration) / 1000000 AS p50Ms,
                quantile(0.95)(Duration) / 1000000 AS p95Ms,
                uniqExact(ResourceAttributes['user.name']) AS users,
                sum(decisions.wasAsked) AS asked,
                sum(decisions.wasDenied) AS denied
            FROM otel_traces
            LEFT JOIN decisions
                ON decisions.conversationId = SpanAttributes['gen_ai.conversation.id']
                AND decisions.callId = SpanAttributes['gen_ai.tool.call.id']
            WHERE SpanAttributes['gen_ai.operation.name'] = 'execute_tool' AND {filter.LogConditions("SpanAttributes")}
            GROUP BY tool, source
            ORDER BY calls DESC
            """, filter.Parameters(), cancellationToken);
}

public sealed record ToolStatsRow(
    string Tool, string Source, long Calls, long Failures, double P50Ms, double P95Ms, long Users, long Asked, long Denied);
