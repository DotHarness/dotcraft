using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class ClientChatGptResponsesWebSocketConnectorTests
{
    [Fact]
    public async Task Connect_SendsHandshakeHeadersAndOffersCompression()
    {
        using var listener = StartListener(out var prefix);
        var accepted = Task.Run(async () =>
        {
            var context = await listener.GetContextAsync();
            var headers = context.Request.Headers;
            var socket = await context.AcceptWebSocketAsync(subProtocol: null);
            return (headers, socket.WebSocket);
        });

        var handshake = await ClientChatGptResponsesWebSocketConnector.Instance.ConnectAsync(
            new Uri(prefix.Replace("http://", "ws://") + "backend-api/codex/responses"),
            [
                new("Authorization", "Bearer token-1"),
                new("User-Agent", "codex_cli_rs/1.0 (linux; x64) dotcraft"),
                new("OpenAI-Beta", ChatGptResponsesWebSocketHandler.WebSocketsBetaValue)
            ],
            null,
            CancellationToken.None);
        var (requestHeaders, server) = await accepted;

        Assert.True(handshake.Succeeded);
        Assert.Equal(101, handshake.StatusCode);
        Assert.Equal("Bearer token-1", requestHeaders["Authorization"]);
        Assert.Equal("codex_cli_rs/1.0 (linux; x64) dotcraft", requestHeaders["User-Agent"]);
        Assert.Equal(ChatGptResponsesWebSocketHandler.WebSocketsBetaValue, requestHeaders["OpenAI-Beta"]);
        Assert.Contains("permessage-deflate", requestHeaders["Sec-WebSocket-Extensions"]);
        handshake.Socket!.Abort();
        server.Abort();
    }

    [Fact]
    public async Task Connect_ReturnsRejectedUpgradeStatusAndHeaders()
    {
        using var listener = StartListener(out var prefix);
        var rejected = Task.Run(async () =>
        {
            var context = await listener.GetContextAsync();
            context.Response.StatusCode = 401;
            context.Response.Headers["x-request-id"] = "req-401";
            context.Response.Close();
        });

        var handshake = await ClientChatGptResponsesWebSocketConnector.Instance.ConnectAsync(
            new Uri(prefix.Replace("http://", "ws://") + "responses"),
            [],
            null,
            CancellationToken.None);
        await rejected;

        Assert.False(handshake.Succeeded);
        Assert.Equal(401, handshake.StatusCode);
        Assert.Equal("req-401", handshake.ResponseHeaders["x-request-id"]);
    }

    [Fact]
    public async Task IdleConnection_DoesNotKeepTheRequestContextAlive()
    {
        using var listener = StartListener(out var prefix);
        var serving = ServeOneResponseAsync(listener);
        await using var pool = new ChatGptResponsesWebSocketPool();
        using var client = new HttpClient(new ChatGptResponsesWebSocketHandler(
            new HttpClientHandler(), pool, ClientChatGptResponsesWebSocketConnector.Instance));

        var context = await Task.Run(() => SendWithContextAsync(client, prefix + "backend-api/codex/responses"));
        using var server = await serving;

        Assert.Equal(1, pool.IdleCount);
        for (var i = 0; i < 20 && context.IsAlive; i++)
        {
            GC.Collect();
            await Task.Delay(20);
        }
        Assert.False(context.IsAlive);
    }

    [Fact]
    public void WebSocketUri_UsesSecureSchemeForHttps()
    {
        Assert.Equal(
            "wss://chatgpt.com/backend-api/codex/responses",
            ChatGptResponsesWebSocketHandler.ToWebSocketUri(new Uri("https://chatgpt.com/backend-api/codex/responses")).AbsoluteUri);
    }

    private static readonly AsyncLocal<object?> RequestContext = new();

    private static async Task<WeakReference> SendWithContextAsync(HttpClient client, string endpoint)
    {
        RequestContext.Value = new object();
        var context = new WeakReference(RequestContext.Value);
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent("""{"model":"gpt-test","input":[],"stream":true}""")
        };
        request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.SessionIdHeader, "root-1");
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        await response.Content.ReadAsStringAsync();
        return context;
    }

    private static async Task<WebSocket> ServeOneResponseAsync(HttpListener listener)
    {
        var context = await listener.GetContextAsync();
        var socket = (await context.AcceptWebSocketAsync(subProtocol: null)).WebSocket;
        await socket.ReceiveAsync(new byte[4096], CancellationToken.None);
        await socket.SendAsync(
            """{"type":"response.completed","response":{"id":"resp_1"}}"""u8.ToArray(),
            WebSocketMessageType.Text,
            endOfMessage: true,
            CancellationToken.None);
        return socket;
    }

    private static HttpListener StartListener(out string prefix)
    {
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        prefix = $"http://127.0.0.1:{port}/";
        var listener = new HttpListener();
        listener.Prefixes.Add(prefix);
        listener.Start();
        return listener;
    }
}
