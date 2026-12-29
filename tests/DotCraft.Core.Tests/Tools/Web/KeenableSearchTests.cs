using System.Net;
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
    public async Task MissingKeyReturnsErrorWithoutSendingARequest()
    {
        var previous = Environment.GetEnvironmentVariable("KEENABLE_API_KEY");
        Environment.SetEnvironmentVariable("KEENABLE_API_KEY", null);
        try
        {
            StubHttpHandler? handler = null;
            var output = await SearchWith(null, _ => throw new InvalidOperationException("Keenable must not be called."), h => handler = h);

            Assert.Empty(handler!.Requests);
            Assert.False(output.Success);
            Assert.Contains("Tools.Web.KeenableApiKey", output.Content);
            Assert.Contains("KEENABLE_API_KEY", output.Content);
        }
        finally
        {
            Environment.SetEnvironmentVariable("KEENABLE_API_KEY", previous);
        }
    }

    [Fact]
    public async Task HttpErrorIsReportedAsError()
    {
        var output = await SearchWith("bad-key", _ => new HttpResponseMessage(HttpStatusCode.Unauthorized)
        {
            Content = new StringContent("{\"error\":\"Invalid API key\"}", Encoding.UTF8, "application/json")
        });

        Assert.False(output.Success);
        Assert.Contains("401", output.Content);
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
            new AppConfig.WebToolsConfig { SearchProvider = "Keenable", KeenableApiKey = apiKey ?? string.Empty },
            null,
            new HttpClient(handler));
        return await tools.WebSearch("dotcraft", 3);
    }

    private static HttpResponseMessage Text(string body, string mediaType = "application/json") =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, mediaType) };
}
