using System.Text.Json.Nodes;
using DotCraft.Mcp;

namespace DotCraft.Context.WorldState;

internal sealed class McpServersSection : IWorldStateSection
{
    public const string SectionId = "mcp_servers";

    private const string Heading = "## MCP servers\nThis replaces any MCP server status shown earlier.";

    public string Id => SectionId;

    public JsonNode? Snapshot(WorldStateContext context)
    {
        if (context.UnavailableMcpServers is not { } servers)
            return null;

        var values = new JsonObject();
        foreach (var server in servers)
            values[server.Name] = server.Reason.ToString();
        return values;
    }

    public string? RenderDiff(WorldStateContext context, PreviousSectionState previous)
    {
        var servers = context.UnavailableMcpServers ?? [];
        if (servers.Count == 0)
            return previous.MayBeShown
                ? $"{Heading}\n\nNo MCP server is still connecting, failed to connect, or waiting for authentication."
                : null;

        var parts = new List<string> { Heading };
        Add(McpUnavailableReason.Connecting,
            "Still connecting. Their tools are added at the start of a later turn once they connect:",
            "If the request may need one of these servers, say it is still connecting rather than that the capability does not exist.");
        Add(McpUnavailableReason.Failed,
            "Failed to connect. These servers are configured, but their tools are unavailable for now:",
            "If the request needs one of these servers, tell the user that it failed to connect.");
        Add(McpUnavailableReason.AuthenticationRequired,
            "Waiting for authentication. Their tools are unavailable until the user signs in:",
            "If the request needs or asks about one of these servers, tell the user to sign in from the MCP settings. Otherwise do not bring it up. Never ask for codes, tokens, or callback URLs in chat.");
        return string.Join("\n\n", parts);

        void Add(McpUnavailableReason reason, string intro, string guidance)
        {
            var names = servers.Where(server => server.Reason == reason).Select(static server => $"- {server.Name}").ToArray();
            if (names.Length > 0)
                parts.Add($"{intro}\n{string.Join('\n', names)}\n\n{guidance}");
        }
    }
}
