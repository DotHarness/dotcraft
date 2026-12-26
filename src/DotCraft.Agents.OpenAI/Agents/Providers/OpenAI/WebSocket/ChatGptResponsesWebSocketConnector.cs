using System.Net;
using System.Net.WebSockets;

namespace DotCraft.Agents;

internal sealed record ChatGptResponsesWebSocketHandshake(
    WebSocket? Socket,
    int StatusCode,
    IReadOnlyDictionary<string, string> ResponseHeaders)
{
    public bool Succeeded => Socket is not null;
}

internal interface IChatGptResponsesWebSocketConnector
{
    Task<ChatGptResponsesWebSocketHandshake> ConnectAsync(
        Uri uri,
        IReadOnlyList<KeyValuePair<string, string>> headers,
        string? subProtocol,
        CancellationToken cancellationToken);
}

internal sealed class ClientChatGptResponsesWebSocketConnector : IChatGptResponsesWebSocketConnector
{
    public static ClientChatGptResponsesWebSocketConnector Instance { get; } = new();

    public async Task<ChatGptResponsesWebSocketHandshake> ConnectAsync(
        Uri uri,
        IReadOnlyList<KeyValuePair<string, string>> headers,
        string? subProtocol,
        CancellationToken cancellationToken)
    {
        var socket = new ClientWebSocket();
        socket.Options.CollectHttpResponseDetails = true;
        socket.Options.DangerousDeflateOptions = new WebSocketDeflateOptions();
        foreach (var (name, value) in headers)
            socket.Options.SetRequestHeader(name, value);
        if (subProtocol is not null)
            socket.Options.AddSubProtocol(subProtocol);

        try
        {
            await socket.ConnectAsync(uri, cancellationToken).ConfigureAwait(false);
            return new ChatGptResponsesWebSocketHandshake(
                socket,
                (int)socket.HttpStatusCode,
                FlattenHeaders(socket.HttpResponseHeaders));
        }
        catch (WebSocketException) when (IsRejectedUpgrade(socket.HttpStatusCode))
        {
            var rejected = new ChatGptResponsesWebSocketHandshake(
                null,
                (int)socket.HttpStatusCode,
                FlattenHeaders(socket.HttpResponseHeaders));
            socket.Dispose();
            return rejected;
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    private static bool IsRejectedUpgrade(HttpStatusCode status) =>
        (int)status >= 200 && status != HttpStatusCode.SwitchingProtocols;

    private static IReadOnlyDictionary<string, string> FlattenHeaders(
        IReadOnlyDictionary<string, IEnumerable<string>>? headers)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (headers is null)
            return result;
        foreach (var (name, values) in headers)
            result[name] = string.Join(", ", values);
        return result;
    }
}
