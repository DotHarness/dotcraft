using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DotCraft.Sessions;

internal static partial class PullRequestEvidence
{
    [GeneratedRegex("""\b(?:gh['",\s]+pr|glab['",\s]+mr)['",\s]+create\b""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex CreateCommand();

    [GeneratedRegex(@"https://(?<host>[a-zA-Z0-9.-]+)/(?<repo>[a-zA-Z0-9_./-]+?)/(?<kind>pull|-/merge_requests)/(?<number>[1-9][0-9]{0,9})\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PullUrl();

    public static bool CreatesPull(ToolCallPayload call) =>
        call is { ToolName: "Exec", Namespace: null or "" }
        && Text(call.Arguments?["command"]) is { } command && CreateCommand().IsMatch(command);

    public static Dictionary<string, string>? Links(string text, bool firstOnly = false)
    {
        Dictionary<string, string>? links = null;
        foreach (Match match in PullUrl().Matches(text))
        {
            var host = match.Groups["host"].Value.ToLowerInvariant();
            var github = host == "github.com";
            var repo = match.Groups["repo"].Value.ToLowerInvariant();
            var parts = repo.Split('/');
            if (github != (match.Groups["kind"].Value == "pull")
                || repo.Length > 1024 || parts.Length < 2 || (github && parts.Length != 2)
                || parts.Any(p => p is "" or "." or ".." || p.Length > 255)
                || !int.TryParse(match.Groups["number"].Value, out var number))
                continue;

            var owner = repo[..repo.LastIndexOf('/')];
            var key = JsonSerializer.Serialize(new object[] { host, owner, parts[^1], number });
            (links ??= []).TryAdd(key, match.Value);
            if (firstOnly) break;
        }
        return links;
    }

    public static Dictionary<string, string>? CreationLinks(ToolResultPayload result)
    {
        var content = result.StructuredContent as JsonObject ?? result.Meta as JsonObject;
        if (content?["exitCode"] is not JsonValue exitCode || !exitCode.TryGetValue<int>(out var code) || code != 0
            || Text(content["status"]) is not (null or "completed"))
            return null;
        return Links(Text(content["output"]) ?? result.Result, firstOnly: true);
    }

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
