using System.Text.Json;

namespace DotCraft.Tools.Web;

internal static class TinySearchClient
{
    private const string Endpoint = "https://api.search.tinyfish.ai/";

    // The API documents a 2,000-character query limit.
    private const int MaxQueryLength = 2000;

    public static async Task<List<WebSearchResult>> SearchAsync(
        HttpClient client,
        WebSearchTarget target,
        string query,
        int count,
        CancellationToken cancellationToken)
    {
        if (target.Error is not null)
            throw new WebToolException(target.Error);
        if (string.IsNullOrWhiteSpace(target.ApiKey))
            throw new WebToolException("Set Tools.Web.TinySearchApiKey or TINYFISH_API_KEY.");

        if (query.Length > MaxQueryLength)
            throw new WebToolException($"TinySearch queries are limited to {MaxQueryLength} characters.");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?query={Uri.EscapeDataString(query)}");
        request.Headers.TryAddWithoutValidation("X-API-Key", target.ApiKey);
        // Fixed app name only; carries no user data.
        request.Headers.TryAddWithoutValidation("X-TF-Client-Name", "DotCraft");

        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new WebToolException(FailureMessage((int)response.StatusCode));
        return ParseResults(body, count);
    }

    private static string FailureMessage(int status) => status switch
    {
        401 => "TinySearch rejected the API key (HTTP 401). Check Tools.Web.TinySearchApiKey or TINYFISH_API_KEY.",
        402 => "TinySearch search failed with HTTP 402: the account is out of credits.",
        429 => "TinySearch search failed with HTTP 429: rate limited. Try again shortly.",
        _ => $"TinySearch search failed with HTTP {status}."
    };

    internal static List<WebSearchResult> ParseResults(string body, int count)
    {
        using var document = ParseJson(body);
        if (document.RootElement.ValueKind != JsonValueKind.Object
            || !document.RootElement.TryGetProperty("results", out var results)
            || results.ValueKind != JsonValueKind.Array)
            throw new WebToolException($"TinySearch returned an unexpected response: {Shorten(body)}");

        // No count parameter exists, so the requested limit is applied here.
        var items = new List<WebSearchResult>();
        foreach (var result in results.EnumerateArray())
        {
            var url = GetString(result, "url");
            if (string.IsNullOrWhiteSpace(url))
                continue;
            items.Add(new WebSearchResult(
                GetString(result, "title") is { Length: > 0 } title ? title : url,
                url,
                GetString(result, "snippet")?.Trim() ?? string.Empty,
                PublishedDate: GetString(result, "date") is { Length: > 0 } date ? date : null));
            if (items.Count == count)
                break;
        }

        return items;
    }

    private static JsonDocument ParseJson(string json)
    {
        try
        {
            return JsonDocument.Parse(json);
        }
        catch (JsonException)
        {
            throw new WebToolException($"TinySearch returned invalid JSON: {Shorten(json)}");
        }
    }

    private static string? GetString(JsonElement element, string property) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(property, out var value)
        && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static string Shorten(string text)
    {
        var trimmed = text.Trim();
        return trimmed.Length <= 300 ? trimmed : trimmed[..300] + "...";
    }
}
