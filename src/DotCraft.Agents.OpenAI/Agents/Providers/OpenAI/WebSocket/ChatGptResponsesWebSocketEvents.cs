using System.ClientModel.Primitives;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Auth.OpenAI;
using OpenAI.Responses;

#pragma warning disable OPENAI001

namespace DotCraft.Agents;

internal enum ChatGptResponsesWebSocketEventKind
{
    Forward,
    Skip,
    WrappedError,
    Closed,
    Binary
}

internal sealed record ChatGptResponsesWebSocketEvent(
    ChatGptResponsesWebSocketEventKind Kind,
    string? Type = null,
    string? Text = null,
    ResponsesErrorEvent? ErrorEvent = null,
    IReadOnlyDictionary<string, string>? Headers = null,
    WebSocketCloseStatus? CloseStatus = null)
{
    public bool IsTerminal => Type is "response.completed" or "response.incomplete" or "response.failed" or "error";
}

internal static class ChatGptResponsesWebSocketEvents
{
    internal const string InterruptAcceptedType = "response.interrupt.accepted";
    internal const string InterruptFailedType = "response.interrupt.failed";

    private static readonly HashSet<string> TransportOnlyTypes = new(StringComparer.Ordinal)
    {
        "response.metadata",
        "codex.response.metadata",
        "codex.rate_limits",
        "responsesapi.websocket_timing",
        InterruptAcceptedType,
        InterruptFailedType
    };

    public static ChatGptResponsesWebSocketEvent Classify(ChatGptResponsesWebSocketMessage message)
    {
        if (message.Type == WebSocketMessageType.Close)
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Closed, CloseStatus: message.CloseStatus);
        if (message.Type != WebSocketMessageType.Text || message.Text is null)
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Binary);

        using var document = JsonDocument.Parse(message.Text);
        var root = document.RootElement;
        if (!root.TryGetProperty("type", out var name) || name.ValueKind != JsonValueKind.String)
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Skip, null, message.Text);

        var type = name.GetString()!;
        if (type == "error")
        {
            var frame = root.Deserialize<ResponsesErrorEvent>()!;
            var kind = frame switch
            {
                { RequiresReconnect: true } or { HttpStatus: not null } => ChatGptResponsesWebSocketEventKind.WrappedError,
                { IsNotification: true } => ChatGptResponsesWebSocketEventKind.Skip,
                _ => ChatGptResponsesWebSocketEventKind.Forward
            };
            var headers = ResponsesErrorEvent.ReadHeaders(frame.Error?.Headers, frame.Headers);
            return new ChatGptResponsesWebSocketEvent(kind, type, message.Text, frame, headers);
        }

        if (!TransportOnlyTypes.Contains(type))
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Forward, type, message.Text);

        root.TryGetProperty("headers", out var metadata);
        return new ChatGptResponsesWebSocketEvent(
            ChatGptResponsesWebSocketEventKind.Skip, type, message.Text, Headers: ResponsesErrorEvent.ReadHeaders(metadata));
    }

    public static byte[] ToSse(ChatGptResponsesWebSocketEvent @event) =>
        Encoding.UTF8.GetBytes($"event: {@event.Type}\ndata: {@event.Text}\n\n");

    public static string? ReadTurnState(ChatGptResponsesWebSocketEvent @event) =>
        @event.Type == "response.metadata"
        && @event.Headers is { } headers
        && headers.TryGetValue(OpenAIAuthConstants.TurnStateHeader, out var value)
        && !string.IsNullOrWhiteSpace(value)
            ? value.Trim()
            : null;

    public static string? ReadResponseId(string text)
    {
        using var document = JsonDocument.Parse(text);
        var root = document.RootElement;
        if (root.TryGetProperty("response", out var response)
            && response.ValueKind == JsonValueKind.Object
            && response.TryGetProperty("id", out var id))
        {
            return id.GetString();
        }

        return root.TryGetProperty("response_id", out var responseId) ? responseId.GetString() : null;
    }

    /// <summary>Round-trips the item through the SDK model so it compares equal to the copy canonical history replays.</summary>
    public static JsonNode? ReadOutputItem(string text)
    {
        if (JsonNode.Parse(text)?["item"] is not JsonObject item)
            return null;
        var parsed = ModelReaderWriter.Read<ResponseItem>(BinaryData.FromString(item.ToJsonString()), ModelReaderWriterOptions.Json)!;
        return JsonNode.Parse(ModelReaderWriter.Write(parsed, ModelReaderWriterOptions.Json).ToString());
    }
}
