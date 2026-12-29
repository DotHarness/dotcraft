using System.Net;
using System.Net.WebSockets;
using DotCraft.Agents;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class OpenAIResponsesWebSocketTransportTests
{
    private const string Body = """{"model":"gpt-test","stream":true,"input":[{"role":"user","content":"hi"}]}""";

    [Fact]
    public async Task PublicApiAbandonmentClosesTheSocketWithoutSendingASubscriptionInterrupt()
    {
        await using var server = new FakeResponsesWebSocketServer
        {
            Respond = (connection, _) => connection.SendAsync(FakeResponsesWebSocketServer.Created("resp_1"))
        };
        await using var transport = new OpenAIResponsesWebSocketTransport(server);
        using var client = Client(transport);
        using var request = Request();
        using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead))
            response.EnsureSuccessStatusCode();

        var connection = Assert.Single(server.Connections);
        Assert.True(connection.Received.TryRead(out _));
        await connection.Received.Completion.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Single(connection.Frames);
    }

    [Fact]
    public async Task PublicApiRequestRejectionPreservesStatusAndBody()
    {
        await using var server = new FakeResponsesWebSocketServer
        {
            Respond = (connection, _) => connection.SendTextAsync(
                """{"type":"error","status":400,"error":{"type":"invalid_request_error","code":"invalid_prompt","message":"rejected"}}""")
        };
        await using var transport = new OpenAIResponsesWebSocketTransport(server);
        using var client = Client(transport);
        using var request = Request();
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("invalid_prompt", await response.Content.ReadAsStringAsync());
        Assert.Single(server.Frames);
    }

    [Fact]
    public async Task DisconnectAfterOutputDoesNotReplayOverHttp()
    {
        await using var server = new FakeResponsesWebSocketServer
        {
            Respond = async (connection, _) =>
            {
                await connection.SendAsync(FakeResponsesWebSocketServer.Delta("partial"));
                await connection.CloseAsync(WebSocketCloseStatus.InternalServerError);
            }
        };
        await using var transport = new OpenAIResponsesWebSocketTransport(server);
        using var client = Client(transport);
        using var request = Request();
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        await using var stream = await response.Content.ReadAsStreamAsync();
        var buffer = new byte[1024];
        Assert.True(await stream.ReadAsync(buffer) > 0);
        await Assert.ThrowsAsync<IOException>(() => stream.ReadAsync(buffer).AsTask());
        Assert.Single(server.Frames);
    }

    private static HttpRequestMessage Request()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "https://api.openai.com/v1/responses")
        {
            Content = new StringContent(Body)
        };
        OpenAIResponsesWebSocketTransport.ConfigureRequest(request, "caller", subscription: false, state: null);
        return request;
    }

    private static HttpClient Client(OpenAIResponsesWebSocketTransport transport)
    {
        var handler = transport.CreateHandler();
        handler.InnerHandler = new UnexpectedHttp();
        return new HttpClient(handler);
    }

    private sealed class UnexpectedHttp : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Unexpected HTTP send.");
    }
}
