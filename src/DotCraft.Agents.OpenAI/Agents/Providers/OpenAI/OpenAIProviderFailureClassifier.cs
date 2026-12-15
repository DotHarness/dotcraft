using System.ClientModel;
using System.ClientModel.Primitives;
using System.Text.Json;

namespace DotCraft.Agents;

internal sealed class OpenAIProviderFailureClassifier(bool isSubscriptionBackend) : IProviderFailureClassifier
{
    public ProviderFailure Classify(Exception exception)
    {
        ArgumentNullException.ThrowIfNull(exception);

        if (exception is ProviderFailureException carried)
            return carried.Failure;

        if (exception is ChatGptResponsesCompactProviderException { Code: "server_error" })
            return new ProviderFailure(ProviderFailureKind.InternalServerError);

        var fallback = DefaultProviderFailureClassifier.Instance.Classify(exception);
        var result = FindClientResultException(exception);
        if (result is null)
            return Refine(fallback, Detail(exception), retryDeadline: null);

        var response = TryGetRawResponse(result);
        var retryDeadline = OpenAIRetryAdvicePipelinePolicy.Capture(response);
        var status = response?.Status ?? result.Status;
        var error = ReadError(response);
        var detail = $"{Detail(exception)} {error.Detail}";
        var baseline = fallback with
        {
            Kind = error.Code switch
            {
                "context_length_exceeded" when status == 400 => ProviderFailureKind.ContextWindowExceeded,
                "invalid_prompt" when status == 400 => ProviderFailureKind.BadRequest,
                "model_not_found" => ProviderFailureKind.BadRequest,
                _ => fallback.Kind == ProviderFailureKind.ContextWindowExceeded
                    ? fallback.Kind
                    : DefaultProviderFailureClassifier.FromStatusCode((System.Net.HttpStatusCode)status)
            },
            HttpStatus = status,
            ProviderErrorCode = error.Code,
            RequestId = TryGetHeader(response, "x-request-id"),
            Message = error.Message ?? $"Provider request failed with HTTP {status}."
        };

        return Refine(baseline, detail, retryDeadline);
    }

    private ProviderFailure Refine(ProviderFailure failure, string detail, ProviderRetryDeadline? retryDeadline)
    {
        var refined = failure with { Kind = ResolveKind(failure, detail, retryDeadline) };
        if (refined.IsTerminal) return refined;
        if (retryDeadline is null && refined.Kind is ProviderFailureKind.RateLimitExceeded)
            retryDeadline = ProviderFailureParsing.ParseRetryAfterFromMessage(detail) is { } delay
                ? ProviderRetryDeadline.FromDelay(delay) : null;
        return refined with { ServerRetryAfter = retryDeadline?.Delay, RetryDeadline = retryDeadline };
    }

    private ProviderFailureKind ResolveKind(
        ProviderFailure failure,
        string detail,
        ProviderRetryDeadline? retryDeadline)
    {
        if (failure.Kind == ProviderFailureKind.ContextWindowExceeded
            || failure.ProviderErrorCode == "model_not_found"
            || failure.HttpStatus == 400 && failure.ProviderErrorCode == "invalid_prompt")
            return failure.Kind;

        if (ProviderFailureParsing.Mentions(detail, "server_is_overloaded")
            || ProviderFailureParsing.Mentions(detail, "insufficient_system_resource")
            || ProviderFailureParsing.Mentions(detail, "turn_rate_limit_exceeded")
            || ProviderFailureParsing.Mentions(detail, "at capacity"))
        {
            return ProviderFailureKind.ServerOverloaded;
        }

        if (ProviderFailureParsing.Mentions(detail, "model_not_found"))
            return ProviderFailureKind.BadRequest;

        if (ProviderFailureParsing.Mentions(detail, "slow_down"))
            return ProviderFailureKind.RateLimitExceeded;

        if (failure.Kind is not ProviderFailureKind.RateLimitExceeded)
            return failure.Kind;

        if (ProviderFailureParsing.LooksLikeQuotaExhausted(detail))
            return ProviderFailureKind.UsageLimitExceeded;

        // Without server retry advice, ordinary subscription plan throttling does not clear
        // within one turn, so it is surfaced rather than retried.
        return isSubscriptionBackend && retryDeadline is null
            ? ProviderFailureKind.ResponseTooManyFailedAttempts
            : ProviderFailureKind.RateLimitExceeded;
    }

    private static ClientResultException? FindClientResultException(Exception exception)
    {
        for (var current = exception; current != null; current = current.InnerException)
        {
            if (current is ClientResultException result)
                return result;
        }

        return null;
    }

    private static PipelineResponse? TryGetRawResponse(
        ClientResultException exception)
    {
        try
        {
            return exception.GetRawResponse();
        }
        catch (InvalidOperationException)
        {
            return null;
        }
    }

    private static string? TryGetHeader(
        PipelineResponse? response,
        string name) =>
        response is not null && response.Headers.TryGetValue(name, out var value) ? value : null;

    private static (string? Code, string? Message, string? Detail) ReadError(PipelineResponse? response)
    {
        try
        {
            var body = response?.Content?.ToString();
            if (string.IsNullOrWhiteSpace(body))
                return default;

            using var document = JsonDocument.Parse(body);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("error", out var error)
                || error.ValueKind != JsonValueKind.Object)
            {
                return default;
            }

            var code = ReadString(error, "code");
            var message = ReadString(error, "message")?.Trim();
            return (code, string.IsNullOrEmpty(message) ? null : message,
                string.Join(' ', code, ReadString(error, "type"), message));
        }
        catch (Exception)
        {
            return default;
        }
    }

    private static string? ReadString(JsonElement error, string name) =>
        error.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static string Detail(Exception exception)
    {
        var parts = new List<string>();
        for (var current = exception; current != null; current = current.InnerException)
            parts.Add(current.Message);
        return string.Join(' ', parts);
    }
}
