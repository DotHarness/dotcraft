using DotCraft.Observatory.Queries;

namespace DotCraft.Observatory.Endpoints;

public static class ApiEndpoints
{
    public static IEndpointRouteBuilder MapObservatoryApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/facets", ([AsParameters] FilterRequest request, UsageQueries usage, CancellationToken ct) =>
            usage.FacetsAsync(request.Filter, ct));

        api.MapGet("/usage", ([AsParameters] FilterRequest request, [AsParameters] BucketRequest bucket, UsageQueries usage, CancellationToken ct) =>
            usage.ListAsync(request.Filter, bucket.Parse(), ct));

        api.MapGet("/activity", ([AsParameters] FilterRequest request, [AsParameters] BucketRequest bucket, UsageQueries usage, CancellationToken ct) =>
            usage.ActivityAsync(request.Filter, bucket.Parse(), ct));

        api.MapGet("/models", ([AsParameters] FilterRequest request, ModelCallQueries models, CancellationToken ct) =>
            models.ModelsAsync(request.Filter, ct));

        api.MapGet("/model-failures", ([AsParameters] FilterRequest request, [AsParameters] BucketRequest bucket, ModelCallQueries models, CancellationToken ct) =>
            models.FailuresAsync(request.Filter, bucket.Parse(), ct));

        api.MapGet("/turns", ([AsParameters] FilterRequest request, string? status, DateTimeOffset? before, TurnQueries turns, CancellationToken ct) =>
            turns.ListAsync(request.Filter, status, before, ct));

        api.MapGet("/turns/{traceId}", async (string traceId, TurnQueries turns, CancellationToken ct) =>
            await turns.GetAsync(traceId, ct) is { } detail ? Results.Ok(detail) : Results.NotFound());

        api.MapGet("/tools", ([AsParameters] FilterRequest request, ToolQueries tools, CancellationToken ct) =>
            tools.ListAsync(request.Filter, ct));

        api.MapGet("/plugins", ([AsParameters] FilterRequest request, PluginQueries plugins, CancellationToken ct) =>
            plugins.ListAsync(request.Filter, ct));

        api.MapGet("/conversations/{conversationId}/content", (string conversationId, ConversationQueries conversations, CancellationToken ct) =>
            conversations.ContentAsync(conversationId, ct));

        return app;
    }
}

public sealed record FilterRequest(DateTimeOffset? From, DateTimeOffset? To, string? User, string? Model)
{
    internal QueryFilter Filter => QueryFilter.Parse(From, To, User, Model);
}

public sealed record BucketRequest(string? Bucket, string? TimeZone)
{
    internal TimeBucket Parse() => TimeBucket.Parse(Bucket, TimeZone);
}
