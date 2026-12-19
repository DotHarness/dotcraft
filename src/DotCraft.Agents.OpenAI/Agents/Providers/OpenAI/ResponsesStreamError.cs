using System.ClientModel.Primitives;
using System.Net;
using System.Text.Json;
using OpenAI.Responses;

#pragma warning disable OPENAI001

namespace DotCraft.Agents;

internal static class ResponsesStreamError
{
    public static ProviderFailure? Read(StreamingResponseUpdate update, bool isSubscriptionBackend)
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
        var kind = error?.RejectionKind(status) ?? status switch
        {
            { } value => DefaultProviderFailureClassifier.FromStatusCode((HttpStatusCode)value),
            _ when code == OpenAIErrorCode.RateLimitExceeded || code == OpenAIErrorCode.SlowDown => ProviderFailureKind.RateLimitExceeded,
            _ when code == OpenAIErrorCode.ServerError => ProviderFailureKind.InternalServerError,
            _ => ProviderFailureKind.ResponseStreamDisconnected
        };
        var eventType = failed ? "response.failed" : "error";
        var failure = new ProviderFailure(kind, status, code?.Value, headers.GetValueOrDefault("x-request-id"))
        {
            Message = message ?? (code is null ? $"Responses {eventType} event received." : $"Responses {eventType}: {code}.")
        };
        return OpenAIProviderFailureClassifier.ApplyRetryAdvice(
            failure, message, delay is { } wait ? ProviderRetryDeadline.FromDelay(wait) : null, isSubscriptionBackend);
    }
}
