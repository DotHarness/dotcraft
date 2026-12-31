using System.Net;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Tools;
using DotCraft.Tools.Web;
using Xunit;

namespace DotCraft.Tests.Tools.Web;

public sealed class TinySearchClientTests
{
    [Fact]
    public async Task SearchGetsQueryAndMapsResults()
    {
        const string body = """
            {"query":"dotcraft agents","results":[
              {"position":1,"site_name":"tinyfish.ai","title":"TinySearch","url":"https://tinyfish.ai/","snippet":" Search built for agents. ","date":"2026-10-30"},
              {"position":2,"title":null,"url":"https://example.org/untitled","snippet":""},
              {"position":3,"title":"No link","url":"","snippet":"dropped"}
            ],"total_results":3,"page":0}
            """;
        StubHttpHandler? handler = null;
        var output = await SearchWith("test-key", _ => Text(body), h => handler = h);

        var request = Assert.Single(handler!.Requests);
        Assert.Equal(HttpMethod.Get, request.Method);
        Assert.Equal("https://api.search.tinyfish.ai/?query=dotcraft%20agents", request.RequestUri!.AbsoluteUri);
        Assert.Equal("test-key", request.Headers.GetValues("X-API-Key").Single());
        Assert.Equal("DotCraft", request.Headers.GetValues("X-TF-Client-Name").Single());
        Assert.Null(handler.Bodies[0]);

        Assert.True(output.Success, output.Content);
        var root = output.StructuredContent!.Value;
        Assert.Equal("tinysearch", root.GetProperty("provider").GetString());
        var results = root.GetProperty("results");
        Assert.Equal(2, results.GetArrayLength());
        Assert.Equal("TinySearch", results[0].GetProperty("title").GetString());
        Assert.Equal("https://tinyfish.ai/", results[0].GetProperty("url").GetString());
        Assert.Equal("Search built for agents.", results[0].GetProperty("snippet").GetString());
        Assert.Equal("2026-10-30", results[0].GetProperty("publishedDate").GetString());
        Assert.Equal("https://example.org/untitled", results[1].GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, results[1].GetProperty("publishedDate").ValueKind);
        Assert.Contains("(2026-10-30)", output.Content);
    }

    [Fact]
    public async Task ResultsAreCappedAtTheRequestedCount()
    {
        var rows = string.Join(",", Enumerable.Range(1, 8).Select(i => $$"""{"title":"r{{i}}","url":"https://example.org/{{i}}","snippet":"s"}"""));
        var output = await SearchWith("test-key", _ => Text($$"""{"results":[{{rows}}]}"""));

        Assert.True(output.Success, output.Content);
        Assert.Equal(3, output.StructuredContent!.Value.GetProperty("results").GetArrayLength());
    }

    [Fact]
    public async Task QueriesOverTheApiLimitAreRejectedWithoutARequest()
    {
        StubHttpHandler? handler = null;
        var tools = new WebTools(
            new AppConfig.WebToolsConfig { SearchProvider = "TinySearch", TinySearchApiKey = "test-key" },
            null,
            new HttpClient(handler = new StubHttpHandler(_ => Text("""{"results":[]}"""))));

        var atLimit = await tools.WebSearch(new string('x', 2000), 3);
        Assert.True(atLimit.Success, atLimit.Content);
        Assert.Single(handler.Requests);

        var output = await tools.WebSearch(new string('x', 2001), 3);
        Assert.False(output.Success);
        Assert.Contains("2000 characters", output.Content);
        Assert.Single(handler.Requests);
    }

    [Fact]
    public async Task MissingKeyReturnsErrorWithoutSendingARequest()
    {
        var previous = Environment.GetEnvironmentVariable("TINYFISH_API_KEY");
        Environment.SetEnvironmentVariable("TINYFISH_API_KEY", null);
        try
        {
            StubHttpHandler? handler = null;
            var output = await SearchWith(null, _ => throw new InvalidOperationException("TinySearch must not be called."), h => handler = h);

            Assert.Empty(handler!.Requests);
            Assert.False(output.Success);
            Assert.Contains("Tools.Web.TinySearchApiKey", output.Content);
            Assert.Contains("TINYFISH_API_KEY", output.Content);
        }
        finally
        {
            Environment.SetEnvironmentVariable("TINYFISH_API_KEY", previous);
        }
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "401")]
    [InlineData(HttpStatusCode.PaymentRequired, "402")]
    [InlineData(HttpStatusCode.TooManyRequests, "429")]
    [InlineData(HttpStatusCode.BadGateway, "502")]
    public async Task HttpErrorIsReportedAsError(HttpStatusCode status, string expected)
    {
        var output = await SearchWith("bad-key", _ => new HttpResponseMessage(status)
        {
            Content = new StringContent("{\"error\":{\"code\":\"X\",\"message\":\"x\"}}", Encoding.UTF8, "application/json")
        });

        Assert.False(output.Success);
        Assert.Contains(expected, output.Content);
        Assert.DoesNotContain("bad-key", output.Content);
    }

    [Theory]
    [InlineData("""{"unexpected":1}""")]
    [InlineData("""["unexpected"]""")]
    [InlineData("<html>")]
    public async Task UnexpectedResponsesAreErrors(string body)
    {
        var output = await SearchWith("test-key", _ => Text(body));

        Assert.False(output.Success);
        Assert.Contains("TinySearch returned", output.Content);
    }

    [Fact]
    public async Task EmptyResultsSucceed()
    {
        var output = await SearchWith("test-key", _ => Text("""{"query":"dotcraft","results":[],"total_results":0,"page":0}"""));

        Assert.True(output.Success, output.Content);
        Assert.Contains("No results found.", output.Content);
    }

    [Fact]
    public async Task AutoDoesNotCallTinySearchEvenWhenAKeyIsConfigured()
    {
        var handler = new StubHttpHandler(request =>
        {
            Assert.DoesNotContain("tinyfish.ai", request.RequestUri!.Host, StringComparison.OrdinalIgnoreCase);
            return Text(
                "event: message\ndata: {\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"Title: DotCraft\\nURL: https://example.org/dotcraft\\nHighlights:\\nAn agent runtime.\"}]},\"jsonrpc\":\"2.0\",\"id\":1}",
                "text/event-stream");
        });
        var tools = new WebTools(
            new AppConfig.WebToolsConfig { TinySearchApiKey = "unused-key" },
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
            new AppConfig.WebToolsConfig { SearchProvider = "TinySearch", TinySearchApiKey = apiKey ?? string.Empty },
            null,
            new HttpClient(handler));
        return await tools.WebSearch("dotcraft agents", 3);
    }

    private static HttpResponseMessage Text(string body, string mediaType = "application/json") =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, mediaType) };
}
