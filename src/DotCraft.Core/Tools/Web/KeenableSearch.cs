using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace DotCraft.Tools.Web;

internal static class KeenableSearch
{
    private const string ApiEndpoint = "https://api.keenable.ai/v1/search";

    private const string PublicEndpoint = "https://api.keenable.ai/v1/search/public";

    private const string AppTitle = "DotCraft";

    private const string KeylessConfigHint = "Set Tools.Web.KeenableApiKey or KEENABLE_API_KEY to use your own Keenable API key, or choose another Tools.Web.SearchProvider.";

    public static async Task<List<WebSearchResult>> SearchAsync(
        HttpClient client,
        WebSearchTarget target,
        string query,
        int count,
        CancellationToken cancellationToken)
    {
        var hasApiKey = !string.IsNullOrWhiteSpace(target.ApiKey);
        using var request = new HttpRequestMessage(HttpMethod.Post, hasApiKey ? ApiEndpoint : PublicEndpoint);
        if (hasApiKey)
            request.Headers.TryAddWithoutValidation("X-API-Key", target.ApiKey);
        else
            request.Headers.TryAddWithoutValidation("X-Keenable-Title", AppTitle);
        request.Content = JsonContent.Create(new { query, max_results = count });

        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new WebToolException(FailureMessage((int)response.StatusCode, hasApiKey, response.Headers.RetryAfter, body));
        return ParseResults(body, count);
    }

    private static string FailureMessage(int status, bool hasApiKey, RetryConditionHeaderValue? retryAfterHeader, string body)
    {
        var (code, retryAfterSeconds, resetsAt) = ParseErrorDetails(body, retryAfterHeader);
        if (hasApiKey)
        {
            return status switch
            {
                401 or 403 => $"Keenable rejected the API key (HTTP {status}). Check Tools.Web.KeenableApiKey or KEENABLE_API_KEY.",
                402 => "Keenable search failed with HTTP 402: the account is out of credits.",
                429 => $"Keenable search failed with HTTP 429: rate limited.{PerSecondRetryHint(retryAfterSeconds, resetsAt)}",
                _ => $"Keenable search failed with HTTP {status}."
            };
        }

        if (status == 429)
        {
            return code switch
            {
                "keyless_monthly_budget_exhausted" => $"Keenable's free search endpoint has reached its monthly limit for this IP.{WindowResetHint(retryAfterSeconds, resetsAt)} {KeylessConfigHint}",
                "public_rate_limit_hourly" => $"Keenable's free search endpoint has reached its hourly limit for this IP.{WindowResetHint(retryAfterSeconds, resetsAt)} {KeylessConfigHint}",
                "public_rate_limit_per_second" => $"Keenable's free search endpoint is rate limited.{PerSecondRetryHint(retryAfterSeconds, resetsAt)} {KeylessConfigHint}",
                "public_domain_requires_api_key" => $"Keenable requires an API key to search this domain. {KeylessConfigHint}",
                _ => $"Keenable's free search endpoint is rate limited (HTTP 429).{WindowResetHint(retryAfterSeconds, resetsAt)} {KeylessConfigHint}"
            };
        }

        return $"Keenable search failed with HTTP {status}. {KeylessConfigHint}";
    }

    private static (string? Code, double? RetryAfterSeconds, string? ResetsAt) ParseErrorDetails(
        string body,
        RetryConditionHeaderValue? retryAfterHeader)
    {
        double? retryAfterSeconds = retryAfterHeader?.Delta is { TotalSeconds: > 0 } delta ? delta.TotalSeconds : null;
        string? resetsAt = null;
        string? code = null;

        var trimmed = body.Trim();
        if (trimmed.StartsWith('{'))
        {
            try
            {
                using var document = JsonDocument.Parse(trimmed);
                var root = document.RootElement;
                code = GetString(root, "code");
                if (retryAfterSeconds is null
                    && root.TryGetProperty("retry_after_seconds", out var ras)
                    && ras.ValueKind == JsonValueKind.Number
                    && ras.TryGetDouble(out var seconds)
                    && seconds > 0)
                {
                    retryAfterSeconds = seconds;
                }

                if (root.TryGetProperty("limit", out var limit)
                    && GetString(limit, "resets_at") is { Length: > 0 } limitReset)
                {
                    resetsAt = limitReset;
                }
            }
            catch (JsonException)
            {
            }
        }

        return (code, retryAfterSeconds, resetsAt);
    }

    private static string WindowResetHint(double? retryAfterSeconds, string? resetsAt) =>
        !string.IsNullOrWhiteSpace(resetsAt)
            ? $" Resets at {resetsAt}."
            : retryAfterSeconds is > 0
                ? $" Try again in {FormatSeconds(retryAfterSeconds.Value)}."
                : string.Empty;

    private static string PerSecondRetryHint(double? retryAfterSeconds, string? resetsAt) =>
        retryAfterSeconds is > 0
            ? $" Try again in {FormatSeconds(retryAfterSeconds.Value)}."
            : !string.IsNullOrWhiteSpace(resetsAt)
                ? $" Resets at {resetsAt}."
                : " Try again shortly.";

    private static string FormatSeconds(double seconds) =>
        $"{Math.Max(1, (long)Math.Ceiling(seconds))}s";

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
