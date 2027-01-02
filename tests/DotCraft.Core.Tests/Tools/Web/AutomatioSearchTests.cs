using System.Net;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Tools;
using DotCraft.Tools.Web;
using Xunit;

namespace DotCraft.Tests.Tools.Web;

public sealed class AutomatioSearchTests
{
    [Fact]
    public async Task SearchGetsQueryAndMapsResults()
    {
        const string body = """
            {"success":true,"data":{"query_used":"dotcraft agents","total_results":3,"results":[
              {"title":"Automatio","url":"https://automatio.ai/","description":" Web tools for agents. ","date":"Jan 2, 2027","content":""},
              {"title":null,"url":"https://example.org/untitled","description":""},
              {"title":"No link","url":"","description":"dropped"}
            ]},"credits_charged":1}
            """;
        StubHttpHandler? handler = null;
        var output = await SearchWith("test-key", _ => Text(body), h => handler = h);

        var request = Assert.Single(handler!.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal("https://automatio.ai/api/v1/tools/web_search", request.RequestUri!.AbsoluteUri);
        Assert.Equal("Bearer test-key", request.Headers.Authorization!.ToString());
        Assert.Equal("""{"query":"dotcraft agents"}""", handler.Bodies[0]);

        Assert.True(output.Success, output.Content);
        var root = output.StructuredContent!.Value;
        Assert.Equal("automatio", root.GetProperty("provider").GetString());
        var results = root.GetProperty("results");
        Assert.Equal(2, results.GetArrayLength());
        Assert.Equal("Automatio", results[0].GetProperty("title").GetString());
        Assert.Equal("https://automatio.ai/", results[0].GetProperty("url").GetString());
        Assert.Equal("Web tools for agents.", results[0].GetProperty("snippet").GetString());
        Assert.Equal("Jan 2, 2027", results[0].GetProperty("publishedDate").GetString());
        Assert.Equal("https://example.org/untitled", results[1].GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, results[1].GetProperty("publishedDate").ValueKind);
        Assert.Contains("(Jan 2, 2027)", output.Content);
    }

    [Fact]
    public async Task ResultsAreCappedAtTheRequestedCount()
    {
        var rows = string.Join(",", Enumerable.Range(1, 8).Select(i => $$"""{"title":"r{{i}}","url":"https://example.org/{{i}}","description":"s"}"""));
        var output = await SearchWith("test-key", _ => Text($$$"""{"data":{"results":[{{{rows}}}]}}"""));

        Assert.True(output.Success, output.Content);
        Assert.Equal(3, output.StructuredContent!.Value.GetProperty("results").GetArrayLength());
    }

    [Fact]
    public async Task MissingKeyReturnsErrorWithoutSendingARequest()
    {
        var previous = Environment.GetEnvironmentVariable("AUTOMATIO_API_KEY");
        Environment.SetEnvironmentVariable("AUTOMATIO_API_KEY", null);
        try
        {
            StubHttpHandler? handler = null;
            var output = await SearchWith(null, _ => throw new InvalidOperationException("Automatio must not be called."), h => handler = h);

            Assert.Empty(handler!.Requests);
            Assert.False(output.Success);
            Assert.Contains("Tools.Web.AutomatioApiKey", output.Content);
            Assert.Contains("AUTOMATIO_API_KEY", output.Content);
        }
        finally
        {
            Environment.SetEnvironmentVariable("AUTOMATIO_API_KEY", previous);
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
    [InlineData("""{"data":{"results":"x"}}""")]
    [InlineData("<html>")]
    public async Task UnexpectedResponsesAreErrors(string body)
    {
        var output = await SearchWith("test-key", _ => Text(body));

        Assert.False(output.Success);
        Assert.Contains("Automatio returned", output.Content);
    }

    [Fact]
    public async Task EmptyResultsSucceed()
    {
        var output = await SearchWith("test-key", _ => Text("""{"success":true,"data":{"total_results":0,"results":[]}}"""));

        Assert.True(output.Success, output.Content);
        Assert.Contains("No results found.", output.Content);
    }

    [Fact]
    public async Task AutoDoesNotCallAutomatioEvenWhenAKeyIsConfigured()
    {
        var handler = new StubHttpHandler(request =>
        {
            Assert.DoesNotContain("automatio.ai", request.RequestUri!.Host, StringComparison.OrdinalIgnoreCase);
            return Text(
                "event: message\ndata: {\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"Title: DotCraft\\nURL: https://example.org/dotcraft\\nHighlights:\\nAn agent runtime.\"}]},\"jsonrpc\":\"2.0\",\"id\":1}",
                "text/event-stream");
        });
        var tools = new WebTools(
            new AppConfig.WebToolsConfig { AutomatioApiKey = "unused-key" },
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
            new AppConfig.WebToolsConfig { SearchProvider = "Automatio", AutomatioApiKey = apiKey ?? string.Empty },
            null,
            new HttpClient(handler));
        return await tools.WebSearch("dotcraft agents", 3);
    }

    private static HttpResponseMessage Text(string body, string mediaType = "application/json") =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, mediaType) };
}
