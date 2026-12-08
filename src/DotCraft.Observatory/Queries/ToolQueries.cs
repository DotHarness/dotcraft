using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

// Tool stats read execute_tool spans: dotcraft.tool_result lives in the shorter-lived content table.
public sealed class ToolQueries(ClickHouseClient clickHouse)
{
    public Task<IReadOnlyList<ToolStatsRow>> ToolsAsync(QueryFilter filter, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ToolStatsRow>($"""
            SELECT
                SpanAttributes['gen_ai.tool.name'] AS tool,
                SpanAttributes['dotcraft.tool.source'] AS source,
                count() AS calls,
                countIf(StatusCode = 'Error') AS failures,
                quantile(0.5)(Duration) / 1000000 AS p50Ms,
                quantile(0.95)(Duration) / 1000000 AS p95Ms,
                uniqExact(ResourceAttributes['user.name']) AS users
            FROM otel_traces
            WHERE SpanAttributes['gen_ai.operation.name'] = 'execute_tool' AND {filter.LogConditions("SpanAttributes")}
            GROUP BY tool, source
            ORDER BY calls DESC
            """, filter.Parameters(), cancellationToken);

    public Task<IReadOnlyList<SkillStatsRow>> SkillsAsync(QueryFilter filter, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<SkillStatsRow>($"""
            SELECT
                LogAttributes['skill.name'] AS skill,
                LogAttributes['skill.source'] AS source,
                count() AS invocations,
                countIf(LogAttributes['invocation_type'] = 'explicit') AS explicitInvocations,
                uniqExact(ResourceAttributes['user.name']) AS users
            FROM otel_logs
            WHERE EventName = 'dotcraft.skill_invocation' AND {filter.LogConditions()}
            GROUP BY skill, source
            ORDER BY invocations DESC
            """, filter.Parameters(), cancellationToken);
}

public sealed record ToolStatsRow(string Tool, string Source, long Calls, long Failures, double P50Ms, double P95Ms, long Users);

public sealed record SkillStatsRow(string Skill, string Source, long Invocations, long ExplicitInvocations, long Users);
