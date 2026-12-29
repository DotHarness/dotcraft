using DotCraft.Observatory.ClickHouse;

namespace DotCraft.Observatory.Queries;

public sealed class ModelCallQueries(ClickHouseClient clickHouse)
{
    internal const string Failed =
        "LogAttributes['success'] = 'false' AND LogAttributes['error'] NOT IN "
        + "('System.OperationCanceledException', 'System.Threading.Tasks.TaskCanceledException')";

    public Task<IReadOnlyList<ModelStatsRow>> ModelsAsync(QueryFilter filter, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ModelStatsRow>($"""
            SELECT
                LogAttributes['gen_ai.request.model'] AS model,
                count() AS calls,
                countIf({Failed}) AS failures,
                quantileIf(0.5)(toFloat64OrZero(LogAttributes['duration_ms']), LogAttributes['success'] = 'true') AS p50Ms,
                quantileIf(0.95)(toFloat64OrZero(LogAttributes['duration_ms']), LogAttributes['success'] = 'true') AS p95Ms,
                uniqExact(ResourceAttributes['user.name']) AS users
            FROM otel_logs
            WHERE EventName = 'dotcraft.api_request' AND {filter.LogConditions()}
            GROUP BY model
            ORDER BY calls DESC
            """, filter.Parameters(), cancellationToken);

    public Task<IReadOnlyList<ModelFailureRow>> FailuresAsync(QueryFilter filter, TimeBucket bucket, CancellationToken cancellationToken) =>
        clickHouse.QueryAsync<ModelFailureRow>($"""
            SELECT
                {bucket.Expression} AS bucket,
                LogAttributes['gen_ai.request.model'] AS model,
                ResourceAttributes['user.name'] AS user,
                LogAttributes['status_code'] AS statusCode,
                LogAttributes['error'] AS error,
                count() AS failures
            FROM otel_logs
            WHERE EventName = 'dotcraft.api_request' AND {Failed} AND {filter.LogConditions()}
            GROUP BY bucket, model, user, statusCode, error
            ORDER BY bucket, model, user
            """, bucket.Parameters(filter), cancellationToken);
}

public sealed record ModelStatsRow(string Model, long Calls, long Failures, double? P50Ms, double? P95Ms, long Users);

public sealed record ModelFailureRow(string Bucket, string Model, string User, string StatusCode, string Error, long Failures);
