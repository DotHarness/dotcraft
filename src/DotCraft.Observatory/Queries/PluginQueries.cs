using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

public sealed class PluginQueries(ClickHouseClient clickHouse)
{
    public async Task<IReadOnlyList<PluginStats>> ListAsync(QueryFilter filter, CancellationToken cancellationToken)
    {
        var rows = await clickHouse.QueryAsync<PluginUseRow>($"""
            SELECT
                plugin, kind, name, origin, user,
                count() AS uses,
                sum(failed) AS failures,
                sum(explicit) AS explicitUses,
                concat(replaceOne(toString(toDateTime64(max(usedAt), 6, 'UTC')), ' ', 'T'), 'Z') AS lastUsedAt
            FROM (
                SELECT
                    LogAttributes['skill.plugin_id'] AS plugin,
                    'skill' AS kind,
                    LogAttributes['skill.name'] AS name,
                    if(plugin = '', LogAttributes['skill.source'], '') AS origin,
                    ResourceAttributes['user.name'] AS user,
                    toUInt8(0) AS failed,
                    LogAttributes['invocation_type'] = 'explicit' AS explicit,
                    Timestamp AS usedAt
                FROM otel_logs
                WHERE EventName = 'dotcraft.skill_invocation' AND {filter.LogConditions()}
                UNION ALL
                SELECT
                    LogAttributes['hook.plugin_id'] AS plugin,
                    'hook' AS kind,
                    LogAttributes['hook_event'] AS name,
                    if(plugin = '', LogAttributes['hook_source'], '') AS origin,
                    ResourceAttributes['user.name'] AS user,
                    LogAttributes['status'] IN ('failed', 'timed_out') AS failed,
                    toUInt8(0) AS explicit,
                    Timestamp AS usedAt
                FROM otel_logs
                WHERE EventName = 'dotcraft.hook_execution' AND {filter.LogConditions()}
                UNION ALL
                SELECT
                    substring(SpanAttributes['dotcraft.tool.source'], 8) AS plugin,
                    'tool' AS kind,
                    SpanAttributes['gen_ai.tool.name'] AS name,
                    '' AS origin,
                    ResourceAttributes['user.name'] AS user,
                    {ToolQueries.Failed} AS failed,
                    toUInt8(0) AS explicit,
                    Timestamp AS usedAt
                FROM otel_traces
                WHERE SpanAttributes['gen_ai.operation.name'] = 'execute_tool'
                    AND startsWith(SpanAttributes['dotcraft.tool.source'], 'plugin:')
                    AND {filter.LogConditions("SpanAttributes")}
            )
            GROUP BY plugin, kind, name, origin, user
            """, filter.Parameters(), cancellationToken);
        return Combine(rows);
    }

    internal static IReadOnlyList<PluginStats> Combine(IEnumerable<PluginUseRow> rows) =>
        [.. rows.GroupBy(static row => row.Plugin).Select(static plugin => new PluginStats(
            plugin.Key,
            plugin.Select(static row => row.User).Distinct().LongCount(),
            plugin.Max(static row => row.LastUsedAt)!,
            [.. plugin
                .GroupBy(static row => (row.Kind, row.Name, row.Origin))
                .Select(static part => new PluginPart(
                    part.Key.Kind,
                    part.Key.Name,
                    part.Key.Origin,
                    part.Sum(static row => row.Uses),
                    part.Key.Kind == "skill" ? null : part.Sum(static row => row.Failures),
                    part.Sum(static row => row.ExplicitUses)))
                .OrderByDescending(static part => part.Uses)]))];
}

public sealed record PluginUseRow(
    string Plugin, string Kind, string Name, string Origin, string User, long Uses, long Failures, long ExplicitUses, string LastUsedAt);

/// <summary>An empty <see cref="Plugin"/> holds the skills and hooks that belong to no plugin.</summary>
public sealed record PluginStats(string Plugin, long Users, string LastUsedAt, IReadOnlyList<PluginPart> Parts);

public sealed record PluginPart(string Kind, string Name, string Origin, long Uses, long? Failures, long ExplicitUses);
