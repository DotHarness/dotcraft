using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Tools;
using DotCraft.Tools.Web;
using Xunit;

namespace DotCraft.Tests.Tools.Web;

public sealed class KeenableSearchTests
{
    [Fact]
    public async Task SearchPostsQueryAndMapsResults()
    {
        const string body = """
            {"query":"dotcraft","results":[
              {"title":"Keenable","url":"https://keenable.ai/","snippet":"Search built for agents.","published_at":"2026-10-30T00:00:00Z"},
              {"title":null,"url":"https://example.org/untitled","snippet":""}
            ]}
            """;
        StubHttpHandler? handler = null;
        var output = await SearchWith("test-key", _ => Text(body), h => handler = h);

        var request = Assert.Single(handler!.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal("https://api.keenable.ai/v1/search", request.RequestUri!.ToString());
        Assert.Equal("test-key", request.Headers.GetValues("X-API-Key").Single());
        Assert.False(request.Headers.Contains("X-Keenable-Title"));
        using var sent = JsonDocument.Parse(handler.Bodies[0]!);
        Assert.Equal("dotcraft", sent.RootElement.GetProperty("query").GetString());
        Assert.Equal(3, sent.RootElement.GetProperty("max_results").GetInt32());
        Assert.False(sent.RootElement.TryGetProperty("maxResults", out _));

        Assert.True(output.Success, output.Content);
        var root = output.StructuredContent!.Value;
        Assert.Equal("keenable", root.GetProperty("provider").GetString());
        var results = root.GetProperty("results");
        Assert.Equal(2, results.GetArrayLength());
        Assert.Equal("Keenable", results[0].GetProperty("title").GetString());
        Assert.Equal("https://keenable.ai/", results[0].GetProperty("url").GetString());
        Assert.Equal("Search built for agents.", results[0].GetProperty("snippet").GetString());
        Assert.Equal("https://example.org/untitled", results[1].GetProperty("title").GetString());
        Assert.Equal("2026-10-30T00:00:00Z", results[0].GetProperty("publishedDate").GetString());
        Assert.Equal(JsonValueKind.Null, results[1].GetProperty("publishedDate").ValueKind);
        Assert.Contains("(2026-10-30T00:00:00Z)", output.Content);
    }

    [Fact]
    public async Task MissingKeyUsesPublicEndpointWithAppTitle()
    {
        const string body = """
            {"query":"dotcraft","mode":"pro","results":[
              {"title":"Keenable Public","url":"https://keenable.ai/","snippet":"Keyless search.","published_at":"2026-10-30T00:00:00Z"}
            ]}
            """;
        StubHttpHandler? handler = null;
        var output = await SearchWith(null, _ => Text(body), h => handler = h);

        var request = Assert.Single(handler!.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal("https://api.keenable.ai/v1/search/public", request.RequestUri!.ToString());
        Assert.False(request.Headers.Contains("X-API-Key"));
        Assert.Equal("DotCraft", request.Headers.GetValues("X-Keenable-Title").Single());
        using var sent = JsonDocument.Parse(handler.Bodies[0]!);
        Assert.Equal("dotcraft", sent.RootElement.GetProperty("query").GetString());
        Assert.Equal(3, sent.RootElement.GetProperty("max_results").GetInt32());

        Assert.True(output.Success, output.Content);
        var root = output.StructuredContent!.Value;
        Assert.Equal("keenable", root.GetProperty("provider").GetString());
        var result = Assert.Single(root.GetProperty("results").EnumerateArray());
        Assert.Equal("Keenable Public", result.GetProperty("title").GetString());
        Assert.Equal("Keyless search.", result.GetProperty("snippet").GetString());
    }

    [Theory]
    [InlineData("keyless_monthly_budget_exhausted", "2026-12-01T00:00:00Z", null, "monthly limit", "Resets at 2026-12-01T00:00:00Z.")]
    [InlineData("public_rate_limit_hourly", "2026-11-19T13:00:00Z", null, "hourly limit", "Resets at 2026-11-19T13:00:00Z.")]
    [InlineData("public_rate_limit_per_second", null, 2, "rate limited", "Try again in 2s.")]
    [InlineData("public_domain_requires_api_key", null, null, "requires an API key to search this domain", "Tools.Web.KeenableApiKey")]
    public async Task KeylessRateLimitCodesReportSpecificGuidance(
        string code,
        string? resetsAt,
        int? retryAfterSeconds,
        string expectedReason,
        string expectedDetail)
    {
        var payload = JsonSerializer.Serialize(new
        {
            error = "Rate limit exceeded",
            code,
            retry_after_seconds = retryAfterSeconds,
            limit = resetsAt is null ? null : new { resets_at = resetsAt }
        });
        var output = await SearchWith(null, _ =>
        {
            var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests)
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
            if (retryAfterSeconds is { } seconds)
                response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(seconds));
            return response;
        });

        Assert.False(output.Success);
        Assert.Contains(expectedReason, output.Content);
        Assert.Contains(expectedDetail, output.Content);
        Assert.Contains("Tools.Web.KeenableApiKey", output.Content);
        Assert.Contains("KEENABLE_API_KEY", output.Content);
        Assert.Contains("Tools.Web.SearchProvider", output.Content);
    }

    [Fact]
    public async Task KeylessNonJson429AndServerErrorIncludeConfigHint()
    {
        var rateLimited = await SearchWith(null, _ =>
        {
            var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests)
            {
                Content = new StringContent("Too Many Requests", Encoding.UTF8, "text/plain")
            };
            response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(15));
            return response;
        });
        Assert.False(rateLimited.Success);
        Assert.Contains("429", rateLimited.Content);
        Assert.Contains("Try again in 15s.", rateLimited.Content);
        Assert.Contains("Tools.Web.KeenableApiKey", rateLimited.Content);

        var serverError = await SearchWith(null, _ => new HttpResponseMessage(HttpStatusCode.BadGateway)
        {
            Content = new StringContent("Bad Gateway", Encoding.UTF8, "text/plain")
        });
        Assert.False(serverError.Success);
        Assert.Contains("502", serverError.Content);
        Assert.Contains("Tools.Web.KeenableApiKey", serverError.Content);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "401", "Check Tools.Web.KeenableApiKey")]
    [InlineData(HttpStatusCode.Forbidden, "403", "Check Tools.Web.KeenableApiKey")]
    [InlineData(HttpStatusCode.PaymentRequired, "402", "out of credits")]
    [InlineData(HttpStatusCode.TooManyRequests, "429", "Try again in 3s.")]
    [InlineData(HttpStatusCode.InternalServerError, "500", "HTTP 500.")]
    public async Task KeyedHttpErrorsReportActionableMessages(HttpStatusCode status, string expectedCode, string expectedDetail)
    {
        var output = await SearchWith("bad-key", _ =>
        {
            var response = new HttpResponseMessage(status)
            {
                Content = new StringContent("{\"error\":\"failure\"}", Encoding.UTF8, "application/json")
            };
            if (status == HttpStatusCode.TooManyRequests)
                response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(3));
            return response;
        });

        Assert.False(output.Success);
        Assert.Contains(expectedCode, output.Content);
        Assert.Contains(expectedDetail, output.Content);
        Assert.DoesNotContain("free search endpoint", output.Content);
    }

    [Fact]
    public async Task AutoDoesNotCallKeenableEvenWhenAKeyIsConfigured()
    {
        var handler = new StubHttpHandler(request =>
        {
            Assert.DoesNotContain("keenable.ai", request.RequestUri!.Host, StringComparison.OrdinalIgnoreCase);
            return Text(
                "event: message\ndata: {\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"Title: DotCraft\\nURL: https://example.org/dotcraft\\nHighlights:\\nAn agent runtime.\"}]},\"jsonrpc\":\"2.0\",\"id\":1}",
                "text/event-stream");
        });
        var tools = new WebTools(
            new AppConfig.WebToolsConfig { KeenableApiKey = "unused-key" },
            null,
            new HttpClient(handler));

        var output = await tools.WebSearch("dotcraft", 3);

        Assert.True(output.Success, output.Content);
        Assert.Equal("https://mcp.exa.ai/mcp", Assert.Single(handler.Requests).RequestUri!.ToString());
        Assert.Equal("exa", output.StructuredContent!.Value.GetProperty("provider").GetString());
    }

    private static async Task<ToolExecutionResult> SearchWith(
        string? apiKey,
        Func<HttpRequestMessage, HttpResponseMessage> respond,
        Action<StubHttpHandler>? capture = null)
    {
        var handler = new StubHttpHandler(respond);
        capture?.Invoke(handler);
        var tools = new WebTools(
            new AppConfig.WebToolsConfig { SearchProvider = "Keenable" },
            null,
            new HttpClient(handler),
            new WebSearchTarget(WebSearchProvider.Keenable, apiKey));
        return await tools.WebSearch("dotcraft", 3);
    }

    private static HttpResponseMessage Text(string body, string mediaType = "application/json") =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, mediaType) };
}
