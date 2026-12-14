using Microsoft.Extensions.AI;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;

namespace DotCraft.Mcp;

internal readonly record struct McpCatalogCachePolicy(long? ExpiresAt = null, bool IsPrivate = false)
{
    internal static readonly TimeSpan MaxAge = TimeSpan.FromMinutes(30);

    public McpCatalogCachePolicy Include(ListToolsResult page, long receivedAt)
    {
        var expiry = ExpiresAt;
        if (page.TimeToLive is { } ttl)
        {
            var age = Math.Clamp(ttl.TotalMilliseconds, 0, MaxAge.TotalMilliseconds);
            expiry = Math.Min(expiry ?? long.MaxValue, receivedAt + (long)age);
        }
        return new(expiry, IsPrivate || page.CacheScope == CacheScope.Private);
    }
}

internal static class McpToolDiscovery
{
    public static async Task<(IReadOnlyList<AIFunction> Tools, McpCatalogCachePolicy Policy)> ListAsync(
        McpClient client, CancellationToken cancellationToken)
    {
        var request = new ListToolsRequestParams();
        var tools = new List<AIFunction>();
        var policy = new McpCatalogCachePolicy();
        client.ClearKnownTools();
        do
        {
            var page = await client.ListToolsAsync(request, cancellationToken);
            policy = policy.Include(page, Environment.TickCount64);
            foreach (var tool in page.Tools)
            {
                try
                {
                    client.AddKnownTools([tool]);
                }
                catch (ArgumentException)
                {
                    // Keep a rejected x-mcp-header schema from discarding the rest of the page.
                    continue;
                }
                tools.Add(new McpClientTool(client, tool));
            }
            request.Cursor = page.NextCursor;
        }
        while (request.Cursor is not null);
        return (tools, policy);
    }
}
