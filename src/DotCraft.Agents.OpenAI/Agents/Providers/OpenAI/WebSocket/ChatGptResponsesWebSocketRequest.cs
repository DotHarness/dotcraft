using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Auth.OpenAI;

namespace DotCraft.Agents;

internal sealed class ChatGptResponsesWebSocketContinuation(JsonObject requestProperties, JsonArray input)
{
    public JsonObject RequestProperties { get; } = requestProperties;

    public JsonArray Input { get; } = input;

    public List<JsonNode> OutputItems { get; } = [];

    public string? ResponseId { get; set; }
}

internal static class ChatGptResponsesWebSocketRequest
{
    internal const string ResponseCreateType = "response.create";
    internal const string ResponsesLiteClientMetadataKey = "ws_request_header_x_openai_internal_codex_responses_lite";
    internal const string StreamRequestStartClientMetadataKey = "x-codex-ws-stream-request-start-ms";
    private const string ClientMetadataField = "client_metadata";

    private static readonly HashSet<string> NonContextFields = new(StringComparer.Ordinal)
    {
        "input",
        ClientMetadataField,
        "stream_options",
        "previous_response_id"
    };

    private static readonly string[] LeadingFields = ["model", "stream", "service_tier"];

    internal sealed record Frame(
        byte[] Utf8,
        ChatGptResponsesWebSocketContinuation Continuation,
        string Mode,
        string Reason);

    internal static Frame Build(
        JsonObject body,
        ChatGptResponsesWebSocketContinuation? previous,
        string? turnState,
        bool responsesLite,
        long requestStartUnixMs)
    {
        var input = body["input"] as JsonArray ?? [];
        var requestProperties = new JsonObject();
        foreach (var (name, value) in body)
        {
            if (!NonContextFields.Contains(name))
                requestProperties[name] = value?.DeepClone();
        }

        var continuation = new ChatGptResponsesWebSocketContinuation(requestProperties, (JsonArray)input.DeepClone());
        var reason = TryGetIncrementalStart(previous, requestProperties, input, out var deltaStart);
        var incremental = reason is null;

        var frame = new JsonObject { ["type"] = ResponseCreateType };
        foreach (var field in LeadingFields)
        {
            if (body[field] is { } value)
                frame[field] = value.DeepClone();
        }

        if (incremental)
            frame["previous_response_id"] = previous!.ResponseId;
        var sentInput = new JsonArray();
        for (var i = incremental ? deltaStart : 0; i < input.Count; i++)
            sentInput.Add(input[i]?.DeepClone());
        frame["input"] = sentInput;

        foreach (var (name, value) in body)
        {
            if (frame.ContainsKey(name) || NonContextFields.Contains(name))
                continue;
            frame[name] = value?.DeepClone();
        }

        if (body["stream_options"] is { } streamOptions)
            frame["stream_options"] = streamOptions.DeepClone();
        frame[ClientMetadataField] = BuildClientMetadata(body, turnState, responsesLite, requestStartUnixMs);

        return new Frame(
            JsonSerializer.SerializeToUtf8Bytes(frame),
            continuation,
            incremental ? "incremental" : "full",
            reason ?? "incremental");
    }

    internal static byte[] BuildInterrupt(string responseId) =>
        JsonSerializer.SerializeToUtf8Bytes(new JsonObject
        {
            ["type"] = "response.interrupt",
            ["response_id"] = responseId,
            ["mode"] = "discard_partial_items"
        });

    private static JsonObject BuildClientMetadata(
        JsonObject body,
        string? turnState,
        bool responsesLite,
        long requestStartUnixMs)
    {
        var metadata = body[ClientMetadataField] is JsonObject existing
            ? (JsonObject)existing.DeepClone()
            : new JsonObject();
        if (turnState is not null)
            metadata[OpenAIAuthConstants.TurnStateHeader] = turnState;
        if (responsesLite)
            metadata[ResponsesLiteClientMetadataKey] = "true";
        metadata[StreamRequestStartClientMetadataKey] = requestStartUnixMs.ToString(CultureInfo.InvariantCulture);
        return metadata;
    }

    /// <summary>Returns null when the request extends the previous one, otherwise the reason it does not.</summary>
    private static string? TryGetIncrementalStart(
        ChatGptResponsesWebSocketContinuation? previous,
        JsonObject requestProperties,
        JsonArray input,
        out int deltaStart)
    {
        deltaStart = 0;
        if (previous is null)
            return "no_previous_response";
        if (!JsonNode.DeepEquals(previous.RequestProperties, requestProperties))
            return "request_property_changed";

        var index = 0;
        foreach (var item in previous.Input.Concat(previous.OutputItems))
        {
            if (index >= input.Count)
                return "input_shortened";
            if (!JsonNode.DeepEquals(item, input[index]))
                return "input_mismatch";
            index++;
        }

        deltaStart = index;
        return null;
    }
}
