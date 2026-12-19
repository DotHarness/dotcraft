using System.ClientModel.Primitives;
using System.Net;
using System.Text.Json;
using OpenAI.Responses;

#pragma warning disable OPENAI001

namespace DotCraft.Agents;

internal static class ResponsesStreamError
{
    public static ProviderFailure? Read(StreamingResponseUpdate update)
    {
        // JSON persistence retains nested errors and headers that the SDK's typed fields omit.
        var data = ModelReaderWriter.Write(update, ModelReaderWriterOptions.Json);
        var frame = JsonSerializer.Deserialize<ResponsesErrorEvent>(data.ToMemory().Span)!;
        var failed = update is StreamingResponseFailedUpdate;
        if (!failed && frame.IsNotification)
            return null;

        var error = failed ? frame.Response?.Error : frame.Error ?? frame;
        var code = error?.Code;
        var message = string.IsNullOrWhiteSpace(error?.Message) ? null : error.Message.Trim();
        var status = frame.HttpStatus;
        var headers = ResponsesErrorEvent.ReadHeaders(error?.Headers, frame.Headers);
        var delay = ProviderFailureParsing.ParseRetryAfter(headers.GetValueOrDefault("retry-after"), DateTimeOffset.UtcNow);
        var kind = code?.RejectionKind ?? status switch
        {
            429 when delay is null => ProviderFailureKind.ResponseTooManyFailedAttempts,
            { } value => DefaultProviderFailureClassifier.FromStatusCode((HttpStatusCode)value),
            _ when code == OpenAIErrorCode.RateLimitExceeded || code == OpenAIErrorCode.SlowDown => ProviderFailureKind.RateLimitExceeded,
            _ when code == OpenAIErrorCode.ServerError => ProviderFailureKind.InternalServerError,
            _ => ProviderFailureKind.ResponseStreamDisconnected
        };
        if (kind == ProviderFailureKind.RateLimitExceeded)
            delay ??= ProviderFailureParsing.ParseRetryAfterFromMessage(message);
        var eventType = failed ? "response.failed" : "error";
        return new ProviderFailure(kind, status, code?.Value, headers.GetValueOrDefault("x-request-id"), delay)
        {
            Message = message ?? (code is null ? $"Responses {eventType} event received." : $"Responses {eventType}: {code}.")
        };
    }
}
