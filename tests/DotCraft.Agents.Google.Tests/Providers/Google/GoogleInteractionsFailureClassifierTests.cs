using System.Net;
using DotCraft.Agents;
using Xunit;

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleInteractionsFailureClassifierTests
{
    [Fact]
    public void Classify_DistinguishesPerMinuteFromDailyRateLimits()
    {
        var perMinute = new GoogleInteractionsApiException(
            "Rate limit exceeded",
            HttpStatusCode.TooManyRequests,
            responseBody: """{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Resource exhausted. Try again later."}}""",
            retryAfter: TimeSpan.FromSeconds(12));

        var minuteFailure = GoogleInteractionsFailureClassifier.Instance.Classify(perMinute);
        Assert.Equal(ProviderFailureKind.RateLimitExceeded, minuteFailure.Kind);
        Assert.False(minuteFailure.IsTerminal);
        Assert.Equal(TimeSpan.FromSeconds(12), minuteFailure.ServerRetryAfter);

        var daily = new GoogleInteractionsApiException(
            "Daily limit reached",
            HttpStatusCode.TooManyRequests,
            responseBody: """{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You have reached today's limit.","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"RequestsPerDay","quotaValue":"100"}]}]}}""");

        var dailyFailure = GoogleInteractionsFailureClassifier.Instance.Classify(daily);
        Assert.Equal(ProviderFailureKind.UsageLimitExceeded, dailyFailure.Kind);
        Assert.True(dailyFailure.IsTerminal);

        var notOnPlan = new GoogleInteractionsApiException(
            "Model not included",
            HttpStatusCode.TooManyRequests,
            responseBody: """{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Rate limit exceeded for model gemini-4-carbon (limit: 0 requests per day)"}}""");

        var planFailure = GoogleInteractionsFailureClassifier.Instance.Classify(notOnPlan);
        Assert.Equal(ProviderFailureKind.BadRequest, planFailure.Kind);
        Assert.True(planFailure.IsTerminal);
    }

    [Fact]
    public void Classify_HandlesRpcStatusArrayAndPrepayPaymentRequired()
    {
        var arrayUnauthorized = new GoogleInteractionsApiException(
            "Unauthorized",
            HttpStatusCode.Forbidden,
            responseBody: """[{"error":{"code":403,"status":"PERMISSION_DENIED","message":"API key invalid","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}]""");

        var authFailure = GoogleInteractionsFailureClassifier.Instance.Classify(arrayUnauthorized);
        Assert.Equal(ProviderFailureKind.Unauthorized, authFailure.Kind);
        Assert.Equal("API_KEY_INVALID", authFailure.ProviderErrorCode);

        var prepay = new GoogleInteractionsApiException(
            "Payment required",
            HttpStatusCode.PaymentRequired,
            responseBody: """{"error":{"code":402,"message":"Prepay balance depleted."}}""");

        var prepayFailure = GoogleInteractionsFailureClassifier.Instance.Classify(prepay);
        Assert.Equal(ProviderFailureKind.UsageLimitExceeded, prepayFailure.Kind);
        Assert.True(prepayFailure.IsTerminal);
    }

    [Fact]
    public void Classify_TreatsBudgetExceededTerminalStatusAsUsageLimitExceeded()
    {
        var ex = new GoogleInteractionsApiException(
            "Google Interaction ended with terminal status 'budget_exceeded'.",
            providerErrorCode: "budget_exceeded",
            responseBody: """{"event_type":"interaction.completed","interaction":{"id":"","status":"budget_exceeded"}}""");

        var failure = GoogleInteractionsFailureClassifier.Instance.Classify(ex);
        Assert.Equal(ProviderFailureKind.UsageLimitExceeded, failure.Kind);
        Assert.Equal("budget_exceeded", failure.ProviderErrorCode);
        Assert.True(failure.IsTerminal);
    }
}
