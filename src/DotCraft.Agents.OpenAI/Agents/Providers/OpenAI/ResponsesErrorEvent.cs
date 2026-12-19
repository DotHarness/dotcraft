using System.Text.Json;
using System.Text.Json.Serialization;

namespace DotCraft.Agents;

internal class OpenAIError
{
    public OpenAIErrorCode? Code { get; private init; }
    public string? Message { get; private init; }
    public string? Type { get; private init; }

    [JsonPropertyName("headers")]
    public JsonElement Headers { get; init; }

    [JsonInclude, JsonPropertyName("code")]
    private JsonElement WireCode
    {
        init => Code = AsString(value)?.Trim() is { Length: > 0 } code ? new OpenAIErrorCode(code) : null;
    }

    [JsonInclude, JsonPropertyName("message")]
    private JsonElement WireMessage { init => Message = AsString(value); }

    [JsonInclude, JsonPropertyName("type")]
    private JsonElement WireType { init => Type = AsString(value); }

    public ProviderFailureKind? RejectionKind(int? status) =>
        status == 429 && (Type is "usage_limit_reached" or "usage_not_included" or "insufficient_quota"
            || Code == OpenAIErrorCode.OrganizationUsageLimitExceeded)
            ? ProviderFailureKind.UsageLimitExceeded
            : Code?.RejectionKind;

    private static string? AsString(JsonElement value) =>
        value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}

internal sealed record OpenAIErrorResponse([property: JsonPropertyName("error")] OpenAIError? Error);

internal sealed class ResponsesErrorEvent : OpenAIError
{
    // The HTTP bridge forwards the entire nested object, including fields we don't classify.
    [JsonInclude, JsonPropertyName("error")]
    private JsonElement WrappedError
    {
        get;
        init
        {
            field = value;
            Error = value.ValueKind == JsonValueKind.Object ? value.Deserialize<OpenAIError>() : null;
        }
    }

    [JsonPropertyName("response")]
    public OpenAIErrorResponse? Response { get; init; }

    [JsonInclude, JsonPropertyName("status")]
    private JsonElement? Status { get; init; }

    [JsonInclude, JsonPropertyName("status_code")]
    private JsonElement? StatusCode { get; init; }

    public OpenAIError? Error { get; private init; }

    public int? HttpStatus =>
        (Status ?? StatusCode) is { ValueKind: JsonValueKind.Number } value && value.TryGetInt32(out var status)
            && status is < 200 or >= 300 ? status : null;

    public bool RequiresReconnect => Error?.Code is { RequiresReconnect: true };

    public bool IsNotification =>
        HttpStatus is null && Error is not null && !RequiresReconnect && Error.Code?.RejectionKind is null;

    public byte[] ToHttpErrorBody() => Error is null
        ? JsonSerializer.SerializeToUtf8Bytes(new { error = new { code = Code?.Value, message = Message } })
        : JsonSerializer.SerializeToUtf8Bytes(new { error = WrappedError });

    public static IReadOnlyDictionary<string, string> ReadHeaders(params ReadOnlySpan<JsonElement?> sources)
    {
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var source in sources)
        {
            if (source is not { ValueKind: JsonValueKind.Object } fields)
                continue;
            foreach (var field in fields.EnumerateObject())
            {
                var value = field.Value;
                var text = value.ValueKind switch
                {
                    JsonValueKind.String => value.GetString(),
                    JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False => value.GetRawText(),
                    JsonValueKind.Array => string.Join(", ", value.EnumerateArray().Select(static item => item.ToString())),
                    _ => null
                };
                if (text is not null)
                    headers.TryAdd(field.Name, text);
            }
        }
        return headers;
    }
}
