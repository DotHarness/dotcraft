using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

public sealed class UsageQueries(ClickHouseClient clickHouse)
{
    public Task<IReadOnlyList<UsageRow>> ListAsync(QueryFilter filter, TimeBucket bucket, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<UsageRow>($"""
            SELECT
                {bucket.Expression} AS bucket,
                ResourceAttributes['user.name'] AS user,
                LogAttributes['gen_ai.request.model'] AS model,
                LogAttributes['dotcraft.channel'] AS channel,
                if(LogAttributes['request_kind'] = 'turn' AND LogAttributes['dotcraft.agent.type'] = 'subagent', 'subagent', LogAttributes['request_kind']) AS purpose,
                count() AS calls,
                countIf({ModelCallQueries.Failed}) AS failedCalls,
                sum(toInt64OrZero(LogAttributes['input_tokens'])) AS inputTokens,
                sum(toInt64OrZero(LogAttributes['output_tokens'])) AS outputTokens,
                sum(toInt64OrZero(LogAttributes['cached_input_tokens'])) AS cachedInputTokens,
                sum(toInt64OrZero(LogAttributes['cache_write_input_tokens'])) AS cacheWriteInputTokens,
                sum(toInt64OrZero(LogAttributes['reasoning_output_tokens'])) AS reasoningOutputTokens,
                sumIf(toFloat64OrZero(LogAttributes['cost_usd']), mapContains(LogAttributes, 'cost_usd')) AS costUsd,
                countIf(NOT mapContains(LogAttributes, 'cost_usd')) AS unpricedCalls
            FROM otel_logs
            WHERE EventName = 'dotcraft.api_request' AND {filter.LogConditions()}
            GROUP BY bucket, user, model, channel, purpose
            ORDER BY bucket, user, model
            """, bucket.Parameters(filter), cancellationToken);

    public Task<IReadOnlyList<ActivityRow>> ActivityAsync(QueryFilter filter, TimeBucket bucket, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ActivityRow>($"""
            SELECT {bucket.Expression} AS bucket, ResourceAttributes['user.name'] AS user, count() AS turns
            FROM otel_logs
            WHERE EventName = 'dotcraft.turn_completed' AND {filter.LogConditions()}
            GROUP BY bucket, user
            ORDER BY bucket, user
            """, bucket.Parameters(filter), cancellationToken);

    public async Task<Facets> FacetsAsync(QueryFilter filter, CancellationToken cancellationToken)
    {
        var unfiltered = filter with { User = null, Model = null };
        var rows = await clickHouse.QueryAsync<FacetRow>($"""
            SELECT 'user' AS kind, ResourceAttributes['user.name'] AS value
            FROM otel_logs WHERE EventName IN ('dotcraft.turn_completed', 'dotcraft.api_request') AND {unfiltered.LogConditions()}
            GROUP BY value
            UNION ALL
            SELECT 'model' AS kind, LogAttributes['gen_ai.request.model'] AS value
            FROM otel_logs WHERE EventName IN ('dotcraft.turn_completed', 'dotcraft.api_request') AND {unfiltered.LogConditions()}
            GROUP BY value
            """, unfiltered.Parameters(), cancellationToken);
        return new Facets(
            rows.Where(r => r.Kind == "user" && r.Value.Length > 0).Select(r => r.Value).Order().ToArray(),
            rows.Where(r => r.Kind == "model" && r.Value.Length > 0).Select(r => r.Value).Order().ToArray());
    }
}

public sealed record UsageRow(
    string Bucket,
    string User,
    string Model,
    string Channel,
    string Purpose,
    long Calls,
    long FailedCalls,
    long InputTokens,
    long OutputTokens,
    long CachedInputTokens,
    long CacheWriteInputTokens,
    long ReasoningOutputTokens,
    double CostUsd,
    long UnpricedCalls);

public sealed record ActivityRow(string Bucket, string User, long Turns);

public sealed record FacetRow(string Kind, string Value);

public sealed record Facets(string[] Users, string[] Models);
