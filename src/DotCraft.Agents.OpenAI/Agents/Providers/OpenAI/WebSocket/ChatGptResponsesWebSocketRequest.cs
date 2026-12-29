using System.Buffers;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Auth.OpenAI;

namespace DotCraft.Agents;

internal sealed class ChatGptResponsesWebSocketContinuation(JsonObject requestProperties, byte[][] inputHashes)
{
    public JsonObject RequestProperties { get; } = requestProperties;

    public byte[][] InputHashes { get; } = inputHashes;

    public List<JsonNode> OutputItems { get; } = [];

    public string? ResponseId { get; set; }
}

internal static class ChatGptResponsesWebSocketRequest
{
    internal const string ResponseCreateType = "response.create";
    internal const string ResponsesLiteClientMetadataKey = "ws_request_header_x_openai_internal_codex_responses_lite";
    internal const string StreamRequestStartClientMetadataKey = "x-codex-ws-stream-request-start-ms";
    private const string ClientMetadataField = "client_metadata";
    private const string StreamOptionsField = "stream_options";
    private const int FrameOverheadBytes = 4096;

    private static readonly HashSet<string> NonContextFields = new(StringComparer.Ordinal)
    {
        "input",
        ClientMetadataField,
        StreamOptionsField,
        "previous_response_id"
    };

    private static readonly string[] LeadingFields = ["model", "stream", "service_tier"];

    internal sealed record Frame(
        ReadOnlyMemory<byte> Utf8,
        ChatGptResponsesWebSocketContinuation Continuation,
        string Mode,
        string Reason);

    internal static Frame Build(
        ResponsesRequestBody body,
        ChatGptResponsesWebSocketContinuation? previous,
        string? turnState,
        bool responsesLite,
        long requestStartUnixMs,
        bool subscription)
    {
        var requestProperties = new JsonObject();
        foreach (var (name, value) in body.Fields)
        {
            if (!NonContextFields.Contains(name))
                requestProperties[name] = JsonNode.Parse(value.Span);
        }

        var continuation = new ChatGptResponsesWebSocketContinuation(
            requestProperties, body.Input.Select(static item => SHA256.HashData(item.Span)).ToArray());
        var reason = TryGetIncrementalStart(previous, continuation, body.Input, out var inputStart);
        var incremental = reason is null;

        var skipped = 0;
        for (var i = 0; i < inputStart; i++)
            skipped += body.Input[i].Length;
        var buffer = new ArrayBufferWriter<byte>(body.Length - skipped + FrameOverheadBytes);
        using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            writer.WriteStartObject();
            writer.WriteString("type", ResponseCreateType);
            foreach (var field in LeadingFields)
            {
                if (subscription || field != "stream")
                    WriteFields(writer, body, name => name == field);
            }
            if (incremental)
                writer.WriteString("previous_response_id", previous!.ResponseId);
            writer.WriteStartArray("input");
            for (var i = inputStart; i < body.Input.Count; i++)
                writer.WriteRawValue(body.Input[i].Span, skipInputValidation: true);
            writer.WriteEndArray();
            WriteFields(writer, body, name => !NonContextFields.Contains(name) && !LeadingFields.Contains(name)
                && (subscription || name != "background"));
            if (subscription)
            {
                WriteFields(writer, body, static name => name == StreamOptionsField);
                writer.WritePropertyName(ClientMetadataField);
                BuildClientMetadata(body, turnState, responsesLite, requestStartUnixMs).WriteTo(writer);
            }
            writer.WriteEndObject();
        }

        return new Frame(
            buffer.WrittenMemory,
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

    private static void WriteFields(Utf8JsonWriter writer, ResponsesRequestBody body, Func<string, bool> include)
    {
        foreach (var (name, value) in body.Fields)
        {
            if (!include(name))
                continue;
            writer.WritePropertyName(name);
            writer.WriteRawValue(value.Span, skipInputValidation: true);
        }
    }

    private static JsonObject BuildClientMetadata(
        ResponsesRequestBody body,
        string? turnState,
        bool responsesLite,
        long requestStartUnixMs)
    {
        var metadata = body.ParseField(ClientMetadataField) as JsonObject ?? new JsonObject();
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
        ChatGptResponsesWebSocketContinuation current,
        List<ReadOnlyMemory<byte>> input,
        out int inputStart)
    {
        inputStart = 0;
        if (previous is null)
            return "no_previous_response";
        if (!JsonNode.DeepEquals(previous.RequestProperties, current.RequestProperties))
            return "request_property_changed";

        var hashes = previous.InputHashes;
        var known = hashes.Length + previous.OutputItems.Count;
        for (var i = 0; i < known; i++)
        {
            if (i >= input.Count)
                return "input_shortened";
            var matches = i < hashes.Length
                ? hashes[i].AsSpan().SequenceEqual(current.InputHashes[i])
                : JsonNode.DeepEquals(previous.OutputItems[i - hashes.Length], JsonNode.Parse(input[i].Span));
            if (!matches)
                return "input_mismatch";
        }

        inputStart = known;
        return null;
    }
}
