using System.Net.Http.Json;
using System.Text.Json;

namespace DotCraft.Tools.Web;

internal static class KeenableSearch
{
    private const string Endpoint = "https://api.keenable.ai/v1/search";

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
            throw new WebToolException("Set Tools.Web.KeenableApiKey or KEENABLE_API_KEY.");

        using var request = new HttpRequestMessage(HttpMethod.Post, Endpoint);
        request.Headers.TryAddWithoutValidation("X-API-Key", target.ApiKey);
        request.Content = JsonContent.Create(new { query, max_results = count });

        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new WebToolException($"Keenable search failed with HTTP {(int)response.StatusCode}.");
        return ParseResults(body, count);
    }

    internal static List<WebSearchResult> ParseResults(string body, int count)
    {
        using var document = ParseJson(body);
        if (!document.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
            throw new WebToolException($"Keenable returned an unexpected response: {Shorten(body)}");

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
                PublishedDate: GetString(result, "published_at")));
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
            throw new WebToolException($"Keenable returned invalid JSON: {Shorten(json)}");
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
