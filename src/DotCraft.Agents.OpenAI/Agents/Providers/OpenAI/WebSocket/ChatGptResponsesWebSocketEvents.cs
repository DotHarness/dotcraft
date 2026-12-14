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
    int? Status = null,
    string? ErrorCode = null,
    JsonObject? Error = null,
    IReadOnlyDictionary<string, string>? Headers = null,
    WebSocketCloseStatus? CloseStatus = null)
{
    public bool IsTerminal => Type is "response.completed" or "response.incomplete" or "response.failed" or "error";

    public bool RequiresReconnect => ErrorCode is
        ChatGptResponsesWebSocketEvents.ConnectionLimitReachedCode
        or ChatGptResponsesWebSocketEvents.PreviousResponseNotFoundCode;
}

internal static class ChatGptResponsesWebSocketEvents
{
    internal const string ConnectionLimitReachedCode = "websocket_connection_limit_reached";
    internal const string PreviousResponseNotFoundCode = "previous_response_not_found";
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

        var type = ReadType(message.Text);
        if (type is null)
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Skip, null, message.Text);

        var isError = type == "error";
        if (!isError && !TransportOnlyTypes.Contains(type))
            return new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Forward, type, message.Text);

        var root = JsonNode.Parse(message.Text)!.AsObject();
        if (isError)
        {
            return TryReadWrappedError(root) is { } wrapped
                ? wrapped with { Text = message.Text }
                : new ChatGptResponsesWebSocketEvent(ChatGptResponsesWebSocketEventKind.Forward, type, message.Text);
        }

        return new ChatGptResponsesWebSocketEvent(
            ChatGptResponsesWebSocketEventKind.Skip, type, message.Text, Headers: ReadHeaders(root["headers"]));
    }

    private static string? ReadType(string text)
    {
        using var document = JsonDocument.Parse(text);
        return document.RootElement.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
            ? type.GetString()
            : null;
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

    public static byte[] ToHttpErrorBody(ChatGptResponsesWebSocketEvent @event)
    {
        var error = @event.Error?.DeepClone() as JsonObject ?? new JsonObject();
        return JsonSerializer.SerializeToUtf8Bytes(new JsonObject { ["error"] = error });
    }

    public static bool IsUsageLimit(JsonObject? error) =>
        ReadString(error?["type"]) is "usage_limit_reached" or "usage_not_included" or "insufficient_quota"
        || ReadString(error?["code"]) is "insufficient_quota" or "credit_balance_exhausted" or "organization_usage_limit_exceeded";

    private static string? ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static ChatGptResponsesWebSocketEvent? TryReadWrappedError(JsonObject root)
    {
        var status = ReadStatus(root["status"]) ?? ReadStatus(root["status_code"]);
        var error = root["error"] as JsonObject;
        var code = ReadString(error?["code"]);
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var source in new[] { root["headers"], error?["headers"] })
        {
            if (ReadHeaders(source) is { } parsed)
            {
                foreach (var (name, value) in parsed)
                    headers.TryAdd(name, value);
            }
        }

        var reconnect = code is ConnectionLimitReachedCode or PreviousResponseNotFoundCode;
        if (!reconnect && (status is null || status is >= 200 and < 300))
            return null;

        return new ChatGptResponsesWebSocketEvent(
            ChatGptResponsesWebSocketEventKind.WrappedError,
            "error",
            Status: status,
            ErrorCode: code,
            Error: error,
            Headers: headers);
    }

    private static int? ReadStatus(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<int>(out var status) ? status : null;

    private static IReadOnlyDictionary<string, string>? ReadHeaders(JsonNode? node)
    {
        if (node is not JsonObject headers)
            return null;
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, value) in headers)
        {
            var text = value switch
            {
                JsonValue scalar when scalar.TryGetValue<string>(out var s) => s,
                JsonValue scalar => scalar.ToJsonString(),
                JsonArray array => string.Join(", ", array.Select(static item => item?.ToString())),
                _ => null
            };
            if (text is not null)
                result[name] = text;
        }

        return result;
    }
}
