using System.ClientModel;
using System.ClientModel.Primitives;
using System.Text.Json;

namespace DotCraft.Agents;

internal sealed class OpenAIProviderFailureClassifier(bool isSubscriptionBackend) : IProviderFailureClassifier
{
    public ProviderFailure Classify(Exception exception)
    {
        ArgumentNullException.ThrowIfNull(exception);

        if (DefaultProviderFailureClassifier.FindCarried(exception) is { } carried)
            return carried;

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

        return Refine(baseline, detail, retryDeadline, error);
    }

    private ProviderFailure Refine(
        ProviderFailure failure,
        string detail,
        ProviderRetryDeadline? retryDeadline,
        OpenAIError? error = null)
    {
        var kind = error?.RejectionKind(failure.HttpStatus) ?? ResolveKind(failure, detail);
        return ApplyRetryAdvice(failure with { Kind = kind }, detail, retryDeadline, isSubscriptionBackend);
    }

    internal static ProviderFailure ApplyRetryAdvice(
        ProviderFailure failure, string? detail, ProviderRetryDeadline? retryDeadline, bool isSubscriptionBackend)
    {
        if (failure.IsTerminal && failure.Kind != ProviderFailureKind.ServerOverloaded)
            return failure;

        if (failure.Kind == ProviderFailureKind.RateLimitExceeded && retryDeadline is null)
        {
            if (ProviderFailureParsing.ParseRetryAfterFromMessage(detail) is { } delay)
                retryDeadline = ProviderRetryDeadline.FromDelay(delay);
            else if (isSubscriptionBackend && failure.HttpStatus == 429)
                return failure with { Kind = ProviderFailureKind.ResponseTooManyFailedAttempts };
        }

        return failure with { ServerRetryAfter = retryDeadline?.Delay, RetryDeadline = retryDeadline };
    }

    private static ProviderFailureKind ResolveKind(ProviderFailure failure, string detail)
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

        return failure.Kind == ProviderFailureKind.RateLimitExceeded && ProviderFailureParsing.LooksLikeQuotaExhausted(detail)
            ? ProviderFailureKind.UsageLimitExceeded
            : failure.Kind;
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
