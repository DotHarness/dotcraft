using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace DotCraft.Tools.Web;

internal static class AutomatioSearch
{
    private const string Endpoint = "https://automatio.ai/api/v1/tools/web_search";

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
            throw new WebToolException("Set Tools.Web.AutomatioApiKey or AUTOMATIO_API_KEY.");

        using var request = new HttpRequestMessage(HttpMethod.Post, Endpoint) { Content = JsonContent.Create(new { query }) };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", target.ApiKey);

        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new WebToolException(FailureMessage((int)response.StatusCode));
        return ParseResults(body, count);
    }

    private static string FailureMessage(int status) => status switch
    {
        401 => "Automatio rejected the API key (HTTP 401). Check Tools.Web.AutomatioApiKey or AUTOMATIO_API_KEY.",
        402 => "Automatio search failed with HTTP 402: the account is out of credits.",
        429 => "Automatio search failed with HTTP 429: rate limited. Try again shortly.",
        _ => $"Automatio search failed with HTTP {status}."
    };

    internal static List<WebSearchResult> ParseResults(string body, int count)
    {
        using var document = ParseJson(body);
        if (document.RootElement.ValueKind != JsonValueKind.Object
            || !document.RootElement.TryGetProperty("data", out var data)
            || data.ValueKind != JsonValueKind.Object
            || !data.TryGetProperty("results", out var results)
            || results.ValueKind != JsonValueKind.Array)
            throw new WebToolException($"Automatio returned an unexpected response: {Shorten(body)}");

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
                GetString(result, "description")?.Trim() ?? string.Empty,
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
            throw new WebToolException($"Automatio returned invalid JSON: {Shorten(json)}");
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
