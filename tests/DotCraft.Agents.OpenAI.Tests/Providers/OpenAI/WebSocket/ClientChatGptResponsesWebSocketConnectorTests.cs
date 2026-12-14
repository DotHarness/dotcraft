using System.Net;
using System.Net.Sockets;
using DotCraft.Agents;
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
            CancellationToken.None);
        await rejected;

        Assert.False(handshake.Succeeded);
        Assert.Equal(401, handshake.StatusCode);
        Assert.Equal("req-401", handshake.ResponseHeaders["x-request-id"]);
    }

    [Fact]
    public void WebSocketUri_UsesSecureSchemeForHttps()
    {
        Assert.Equal(
            "wss://chatgpt.com/backend-api/codex/responses",
            ChatGptResponsesWebSocketHandler.ToWebSocketUri(new Uri("https://chatgpt.com/backend-api/codex/responses")).AbsoluteUri);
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
