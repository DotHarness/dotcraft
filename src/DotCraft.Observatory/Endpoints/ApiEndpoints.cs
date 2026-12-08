using DotCraft.Observatory.Queries;

namespace DotCraft.Observatory.Endpoints;

public static class ApiEndpoints
{
    public static IEndpointRouteBuilder MapObservatoryApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/facets", (DateTimeOffset? from, DateTimeOffset? to, UsageQueries usage, CancellationToken ct) =>
            usage.FacetsAsync(QueryFilter.Parse(from, to, null, null), ct));

        api.MapGet("/usage", (DateTimeOffset? from, DateTimeOffset? to, string? user, string? model, UsageQueries usage, CancellationToken ct) =>
            usage.DailyAsync(QueryFilter.Parse(from, to, user, model), ct));

        api.MapGet("/turns", (DateTimeOffset? from, DateTimeOffset? to, string? user, string? model, string? status, DateTimeOffset? before,
            TurnQueries turns, CancellationToken ct) =>
            turns.ListAsync(QueryFilter.Parse(from, to, user, model), status, before, ct));

        api.MapGet("/turns/{traceId}", async (string traceId, TurnQueries turns, CancellationToken ct) =>
            await turns.GetAsync(traceId, ct) is { } detail ? Results.Ok(detail) : Results.NotFound());

        api.MapGet("/tools", (DateTimeOffset? from, DateTimeOffset? to, string? user, string? model, ToolQueries tools, CancellationToken ct) =>
            tools.ToolsAsync(QueryFilter.Parse(from, to, user, model), ct));

        api.MapGet("/skills", (DateTimeOffset? from, DateTimeOffset? to, string? user, string? model, ToolQueries tools, CancellationToken ct) =>
            tools.SkillsAsync(QueryFilter.Parse(from, to, user, model), ct));

        api.MapGet("/conversations/{conversationId}/content", (string conversationId, ConversationQueries conversations, CancellationToken ct) =>
            conversations.ContentAsync(conversationId, ct));

        return app;
    }
}
