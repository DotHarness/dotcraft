using System.ClientModel;
using System.ClientModel.Primitives;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using OpenAI.Responses;

#pragma warning disable OPENAI001

namespace DotCraft.Agents;

internal interface IChatGptResponsesCompactTransport
{
    Task<ChatGptResponsesCompactResponse> CompactAsync(
        ChatGptResponsesCompactRequest requestBody,
        CancellationToken cancellationToken);
}

internal sealed class ChatGptResponsesCompactProviderException(string? code, string? message)
    : InvalidOperationException($"{code ?? "provider_compaction_failed"}: {message ?? "The provider reported an error."}")
{
    public string Code { get; } = code ?? "provider_compaction_failed";
}

internal sealed class SdkChatGptResponsesCompactTransport(ResponsesClient responsesClient)
    : IChatGptResponsesCompactTransport
{
    public async Task<ChatGptResponsesCompactResponse> CompactAsync(
        ChatGptResponsesCompactRequest requestBody,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(requestBody);
        var context = ProviderRequestContextScope.Current;
        var transport = new ModelTransportInfo();
        using var scope = context is null ? null : ProviderRequestContextScope.Push(context with { TransportInfo = transport });
        var started = Stopwatch.GetTimestamp();
        var status = "failed";
        string? failureReason = "provider_compaction_failed";
        int? statusCode = null;
        ChatGptResponsesCompactResponse? completed = null;
        try
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(requestBody, ChatGptResponsesCompactJson.Options);
            using var content = BinaryContent.Create(BinaryData.FromBytes(bytes));
            var result = await responsesClient.CreateResponseAsync(content, new RequestOptions
            {
                BufferResponse = false,
                CancellationToken = cancellationToken
            }).ConfigureAwait(false);
            using var response = result.GetRawResponse();
            statusCode = response.Status;
            response.Headers.TryGetValue("Content-Type", out var contentType);
            if (response.ContentStream == null || contentType?.StartsWith("text/event-stream", StringComparison.OrdinalIgnoreCase) == false)
                throw Invalid("Expected a Responses event stream.");
            completed = await ReadResponseAsync(response.ContentStream, cancellationToken).ConfigureAwait(false);
            status = "completed";
            failureReason = null;
            return completed;
        }
        catch (ClientResultException ex)
        {
            statusCode = ex.Status;
            throw;
        }
        catch (OperationCanceledException)
        {
            status = "cancelled";
            failureReason = "cancelled";
            throw;
        }
        catch (ChatGptResponsesCompactProviderException ex)
        {
            failureReason = ex.Code;
            throw;
        }
        catch (InvalidDataException)
        {
            failureReason = "provider_compaction_invalid_response";
            throw;
        }
        finally
        {
            context?.Diagnostics?.Record(new ModelRuntimeDiagnostic("provider.compaction", new Dictionary<string, object?>
            {
                ["sessionKey"] = context.CurrentIdentity.CurrentThreadId,
                ["providerProtocol"] = "openai-responses",
                ["eventType"] = "compaction.v2",
                ["protocolVersion"] = 2,
                ["requestKind"] = "compaction",
                ["turnId"] = context.CurrentIdentity.TurnId,
                ["modelId"] = requestBody.Model,
                ["status"] = status,
                ["statusCode"] = statusCode,
                ["transport"] = transport.Transport,
                ["fallbackFrom"] = transport.FallbackFrom,
                ["reason"] = transport.Reason,
                ["handshakeStatus"] = transport.HandshakeStatus,
                ["failureReason"] = failureReason,
                ["inputItemCount"] = requestBody.Input.Count,
                ["responseId"] = completed?.ResponseId,
                ["usagePresent"] = completed?.InputTokens != null,
                ["inputTokens"] = completed?.InputTokens,
                ["outputTokens"] = completed?.OutputTokens,
                ["durationMs"] = Stopwatch.GetElapsedTime(started).TotalMilliseconds
            }));
        }
    }

    internal static async Task<ChatGptResponsesCompactResponse> ReadResponseAsync(
        Stream stream, CancellationToken cancellationToken)
    {
        var output = new List<JsonElement>();
        await foreach (var (data, atEof) in ResponsesSseReader.ReadDataAsync(stream, cancellationToken).ConfigureAwait(false))
        {
            try
            {
                if (data == "[DONE]")
                    throw Invalid("Stream ended before response.completed.");
                var update = JsonSerializer.Deserialize<CompactStreamEvent>(data, ChatGptResponsesCompactJson.Options)
                    ?? throw Invalid("Empty stream event.");
                switch (update.Type)
                {
                    case "response.output_item.done":
                        if (update.Item is not { ValueKind: JsonValueKind.Object } item)
                            throw Invalid("Output event must contain an object item.");
                        if (item.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
                            && type.GetString() == "compaction")
                            output.Add(item.Clone());
                        break;
                    case "response.completed":
                        if (update.Response is not { Id.Length: > 0 } response
                            || response.Status is not (null or "completed"))
                            throw Invalid("Completed event must contain a successful response identity.");
                        var result = new ChatGptResponsesCompactResponse
                        {
                            ResponseId = response.Id,
                            ResponseModel = response.Model,
                            InputTokens = response.Usage?.InputTokens,
                            OutputTokens = response.Usage?.OutputTokens,
                            CachedInputTokens = response.Usage?.InputDetails?.CachedTokens,
                            ReasoningOutputTokens = response.Usage?.OutputDetails?.ReasoningTokens,
                            Output = output
                        };
                        OpenAIResponsesCompactor.ValidateOutput(result);
                        return result;
                    case "response.failed":
                    case "error":
                    case "response.error":
                        if (TryReadError(update.Response?.Error, out var code, out var message)
                            || TryReadError(update.Error, out code, out message)
                            || TryReadError(JsonSerializer.Deserialize<JsonElement>(data), out code, out message))
                            throw new ChatGptResponsesCompactProviderException(code, message);
                        throw Invalid($"Stream ended with {update.Type}.");
                    case "response.incomplete":
                        throw Invalid($"Stream ended with {update.Type}.");
                    case null:
                        throw Invalid("Stream event type is required.");
                }
            }
            catch (JsonException ex) when (atEof)
            {
                throw new EndOfStreamException("Stream ended during a Responses SSE event.", ex);
            }
            catch (JsonException ex)
            {
                throw new InvalidDataException("provider_compaction_invalid_response: Malformed Responses SSE event.", ex);
            }
        }
        throw new EndOfStreamException("Stream ended before response.completed.");
    }

    private static InvalidDataException Invalid(string message) =>
        new($"provider_compaction_invalid_response: {message}");

    private static bool TryReadError(JsonElement? element, out string? code, out string? message)
    {
        code = null;
        message = null;
        if (element is not { ValueKind: JsonValueKind.Object } error)
            return false;
        code = ReadString(error, "code");
        message = ReadString(error, "message");
        return code != null || message != null;
    }

    private static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private sealed record CompactStreamEvent(
        string? Type,
        JsonElement? Item,
        CompactCompletion? Response,
        JsonElement? Error);

    private sealed record CompactCompletion(string? Id, string? Model, string? Status, CompactUsage? Usage, JsonElement? Error);

    private sealed record CompactUsage(
        [property: JsonPropertyName("input_tokens")] long? InputTokens,
        [property: JsonPropertyName("output_tokens")] long? OutputTokens,
        [property: JsonPropertyName("input_tokens_details")] CompactInputDetails? InputDetails,
        [property: JsonPropertyName("output_tokens_details")] CompactOutputDetails? OutputDetails);

    private sealed record CompactInputDetails([property: JsonPropertyName("cached_tokens")] long? CachedTokens);
    private sealed record CompactOutputDetails([property: JsonPropertyName("reasoning_tokens")] long? ReasoningTokens);
}
