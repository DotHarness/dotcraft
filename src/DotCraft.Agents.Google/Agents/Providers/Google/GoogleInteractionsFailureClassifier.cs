using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using DotCraft.Context.Compaction;

namespace DotCraft.Agents;

internal sealed partial class GoogleInteractionsFailureClassifier : IProviderFailureClassifier
{
    internal static readonly GoogleInteractionsFailureClassifier Instance = new();

    public ProviderFailure Classify(Exception exception)
    {
        if (DefaultProviderFailureClassifier.FindCarried(exception) is { } carried)
            return carried;

        var fallback = DefaultProviderFailureClassifier.Instance.Classify(exception);
        var apiException = FindApiException(exception);
        if (apiException is null)
            return fallback;

        var parsed = ParseErrorBody(apiException.ResponseBody, apiException.Message);
        var status = apiException.StatusCode is { } code ? (int)code : fallback.HttpStatus;
        var errorCode = parsed.Reason ?? parsed.Status ?? apiException.ProviderErrorCode;
        var kind = ResolveKind(status, parsed, errorCode);
        var retryAfter = kind == ProviderFailureKind.RateLimitExceeded
            ? apiException.RetryAfter ?? ProviderFailureParsing.ParseRetryAfterFromMessage(parsed.Message)
            : null;

        return fallback with
        {
            Kind = kind,
            HttpStatus = status,
            ProviderErrorCode = errorCode,
            Message = parsed.Message,
            ServerRetryAfter = retryAfter
        };
    }

    internal static ParsedGoogleError ParseErrorBody(string? rawBody, string? fallbackMessage = null)
    {
        var fallback = string.IsNullOrWhiteSpace(fallbackMessage) ? "Google Interactions API request failed." : fallbackMessage.Trim();
        if (string.IsNullOrWhiteSpace(rawBody))
            return new ParsedGoogleError(fallback, null, null, null);

        var trimmed = rawBody.Trim();
        var json = trimmed.StartsWith('{') || trimmed.StartsWith('[')
            ? trimmed
            : ExtractSseDataLine(trimmed);
        if (string.IsNullOrWhiteSpace(json))
            return new ParsedGoogleError(trimmed, null, null, null);

        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0
                ? doc.RootElement[0]
                : doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new ParsedGoogleError(trimmed, null, null, null);

            var errorObj = root.TryGetProperty("error", out var nested) && nested.ValueKind == JsonValueKind.Object
                ? nested
                : root;

            var message = errorObj.TryGetProperty("message", out var msgProp) && msgProp.ValueKind == JsonValueKind.String
                ? msgProp.GetString() ?? fallback
                : fallback;
            var status = errorObj.TryGetProperty("status", out var statusProp) && statusProp.ValueKind == JsonValueKind.String
                ? statusProp.GetString()
                : errorObj.TryGetProperty("code", out var codeProp) && codeProp.ValueKind == JsonValueKind.String
                    ? codeProp.GetString()
                    : null;

            string? reason = null;
            long? perDayQuotaLimit = null;
            if (errorObj.TryGetProperty("details", out var details) && details.ValueKind == JsonValueKind.Array)
            {
                foreach (var detail in details.EnumerateArray())
                {
                    if (detail.ValueKind != JsonValueKind.Object)
                        continue;
                    var type = detail.TryGetProperty("@type", out var typeProp) && typeProp.ValueKind == JsonValueKind.String
                        ? typeProp.GetString()
                        : null;
                    if (type is not null && type.EndsWith("google.rpc.ErrorInfo", StringComparison.Ordinal)
                        && detail.TryGetProperty("reason", out var reasonProp)
                        && reasonProp.ValueKind == JsonValueKind.String)
                    {
                        reason ??= reasonProp.GetString();
                    }
                    else if (type is not null && type.EndsWith("google.rpc.QuotaFailure", StringComparison.Ordinal)
                        && detail.TryGetProperty("violations", out var violations)
                        && violations.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var violation in violations.EnumerateArray())
                        {
                            if (violation.ValueKind != JsonValueKind.Object)
                                continue;
                            var quotaId = violation.TryGetProperty("quotaId", out var qid) && qid.ValueKind == JsonValueKind.String
                                ? qid.GetString()
                                : null;
                            if (quotaId is null || !quotaId.Contains("PerDay", StringComparison.OrdinalIgnoreCase))
                                continue;
                            if (violation.TryGetProperty("quotaValue", out var qVal))
                            {
                                if (qVal.ValueKind == JsonValueKind.Number && qVal.TryGetInt64(out var num))
                                    perDayQuotaLimit = num;
                                else if (qVal.ValueKind == JsonValueKind.String && long.TryParse(qVal.GetString(), out var parsedNum))
                                    perDayQuotaLimit = parsedNum;
                                else
                                    perDayQuotaLimit ??= -1;
                            }
                            else
                            {
                                perDayQuotaLimit ??= -1;
                            }
                        }
                    }
                }
            }

            return new ParsedGoogleError(message, status, reason, perDayQuotaLimit);
        }
        catch (JsonException)
        {
            return new ParsedGoogleError(trimmed, null, null, null);
        }
    }

    private static ProviderFailureKind ResolveKind(int? status, ParsedGoogleError error, string? errorCode)
    {
        if (string.Equals(errorCode, "budget_exceeded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error.Status, "budget_exceeded", StringComparison.OrdinalIgnoreCase))
        {
            return ProviderFailureKind.UsageLimitExceeded;
        }

        if (status == 429
            || string.Equals(error.Status, "RESOURCE_EXHAUSTED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(errorCode, "RESOURCE_EXHAUSTED", StringComparison.OrdinalIgnoreCase))
        {
            var perDayMatch = PerDayLimitRegex().Match(error.Message);
            var isDailyMessage = DailyLimitRegex().IsMatch(error.Message);
            if (error.PerDayQuotaLimit == 0 || (perDayMatch.Success && perDayMatch.Groups[1].Value == "0"))
                return ProviderFailureKind.BadRequest;
            if (isDailyMessage || perDayMatch.Success || error.PerDayQuotaLimit.HasValue)
                return ProviderFailureKind.UsageLimitExceeded;
            if (ProviderFailureParsing.LooksLikeQuotaExhausted(error.Reason)
                || ProviderFailureParsing.Mentions(error.Message, "billing")
                || ProviderFailureParsing.Mentions(error.Message, "prepay")
                || ProviderFailureParsing.Mentions(error.Message, "insufficient credits"))
                return ProviderFailureKind.UsageLimitExceeded;
            return ProviderFailureKind.RateLimitExceeded;
        }

        if (status == 402)
            return ProviderFailureKind.UsageLimitExceeded;

        if (status is 401 or 403
            || string.Equals(error.Status, "UNAUTHENTICATED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error.Status, "PERMISSION_DENIED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error.Reason, "API_KEY_INVALID", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error.Reason, "ACCESS_TOKEN_SCOPE_INSUFFICIENT", StringComparison.OrdinalIgnoreCase))
        {
            return ProviderFailureKind.Unauthorized;
        }

        if (status == 400 || string.Equals(error.Status, "INVALID_ARGUMENT", StringComparison.OrdinalIgnoreCase))
        {
            if (CompactionErrors.IsPromptTooLongMessage(error.Message)
                || ProviderFailureParsing.Mentions(error.Message, "exceeds the maximum number of tokens")
                || ProviderFailureParsing.Mentions(error.Message, "input token count"))
            {
                return ProviderFailureKind.ContextWindowExceeded;
            }
            return ProviderFailureKind.BadRequest;
        }

        if (status is 503 or 529
            || string.Equals(error.Status, "UNAVAILABLE", StringComparison.OrdinalIgnoreCase)
            || ProviderFailureParsing.Mentions(error.Message, "overloaded"))
        {
            return ProviderFailureKind.ServerOverloaded;
        }

        return status is { } value
            ? DefaultProviderFailureClassifier.FromStatusCode((HttpStatusCode)value)
            : ProviderFailureKind.Other;
    }

    private static string? ExtractSseDataLine(string raw)
    {
        foreach (var line in raw.Split('\n'))
        {
            var trimmed = line.Trim();
            if (trimmed.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                var payload = trimmed[5..].Trim();
                if (!string.IsNullOrEmpty(payload) && !string.Equals(payload, "[DONE]", StringComparison.Ordinal))
                    return payload;
            }
        }
        return null;
    }

    private static GoogleInteractionsApiException? FindApiException(Exception exception)
    {
        for (var current = exception; current != null; current = current.InnerException)
        {
            if (current is GoogleInteractionsApiException api)
                return api;
        }
        return null;
    }

    [GeneratedRegex(@"reached today's .*? limit", RegexOptions.IgnoreCase)]
    private static partial Regex DailyLimitRegex();

    [GeneratedRegex(@"rate limit exceeded(?: for model \S+)? \(limit: (\d+) (?:tokens|requests) per day\)", RegexOptions.IgnoreCase)]
    private static partial Regex PerDayLimitRegex();

    internal sealed record ParsedGoogleError(
        string Message,
        string? Status,
        string? Reason,
        long? PerDayQuotaLimit);
}
