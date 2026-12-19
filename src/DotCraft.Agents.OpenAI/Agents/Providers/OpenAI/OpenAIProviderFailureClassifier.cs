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

        if (exception is ChatGptResponsesCompactProviderException compact
            && compact.Code == OpenAIErrorCode.ServerError.Value)
            return new ProviderFailure(ProviderFailureKind.InternalServerError);

        var fallback = DefaultProviderFailureClassifier.Instance.Classify(exception);
        var result = FindClientResultException(exception);
        if (result is null)
            return Refine(fallback, Detail(exception), retryDeadline: null);

        var response = TryGetRawResponse(result);
        var retryDeadline = OpenAIRetryAdvicePipelinePolicy.Capture(response);
        var status = response?.Status ?? result.Status;
        var error = ReadError(response);
        var code = error?.Code;
        var message = error?.Message?.Trim();
        var detail = $"{Detail(exception)} {code?.Value} {error?.Type} {message}";
        var baseline = fallback with
        {
            Kind = fallback.Kind == ProviderFailureKind.ContextWindowExceeded
                ? fallback.Kind
                : DefaultProviderFailureClassifier.FromStatusCode((System.Net.HttpStatusCode)status),
            HttpStatus = status,
            ProviderErrorCode = code?.Value,
            RequestId = TryGetHeader(response, "x-request-id"),
            Message = string.IsNullOrEmpty(message) ? $"Provider request failed with HTTP {status}." : message
        };

        return Refine(baseline, detail, retryDeadline, code);
    }

    private ProviderFailure Refine(
        ProviderFailure failure,
        string detail,
        ProviderRetryDeadline? retryDeadline,
        OpenAIErrorCode? code = null)
    {
        var refined = failure with { Kind = code?.RejectionKind ?? ResolveKind(failure, detail, retryDeadline) };
        if (refined.IsTerminal && refined.Kind != ProviderFailureKind.ServerOverloaded) return refined;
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
        if (failure.Kind == ProviderFailureKind.ContextWindowExceeded)
            return failure.Kind;

        if (OpenAIErrorCode.ServerIsOverloaded.MentionedIn(detail)
            || OpenAIErrorCode.InsufficientSystemResource.MentionedIn(detail)
            || OpenAIErrorCode.TurnRateLimitExceeded.MentionedIn(detail)
            || ProviderFailureParsing.Mentions(detail, "at capacity"))
        {
            return ProviderFailureKind.ServerOverloaded;
        }

        if (OpenAIErrorCode.ModelNotFound.MentionedIn(detail))
            return ProviderFailureKind.BadRequest;

        if (OpenAIErrorCode.SlowDown.MentionedIn(detail))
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

    private static OpenAIError? ReadError(PipelineResponse? response)
    {
        try
        {
            return response?.Content is { } body && !body.IsEmpty
                ? JsonSerializer.Deserialize<OpenAIErrorResponse>(body.ToMemory().Span)?.Error
                : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static string Detail(Exception exception)
    {
        var parts = new List<string>();
        for (var current = exception; current != null; current = current.InnerException)
            parts.Add(current.Message);
        return string.Join(' ', parts);
    }
}
