using DotCraft.Sessions;
using DotCraft.Tracing;

namespace DotCraft.Agents;

public sealed class ModelTransportInfo
{
    public string? Transport { get; set; }
    public string? FallbackFrom { get; set; }
    public string? Reason { get; set; }
    public int? HandshakeStatus { get; set; }
}

public sealed class ModelStreamAttemptRuntimeContext(int attemptNumber)
{
    public int AttemptNumber { get; } = attemptNumber;

    public int? RequestIndex { get; } = PromptCacheRequestShapeTraceScope.RequestIndex;

    public string? TurnId { get; } = ProviderRequestContextScope.Current?.CurrentIdentity.TurnId;

    public ModelTransportInfo TransportInfo { get; } = new();

    public int? StatusCode { get; private set; }

    public string? RequestId { get; private set; }

    public string? SessionIdHash { get; private set; }

    public string? ThreadIdHash { get; private set; }

    public string? PromptCacheKeyHash { get; private set; }

    /// <summary>Set by a transport that can retry over a fallback; returns whether this call switched it.</summary>
    public Func<bool>? SwitchToFallbackTransport { get; set; }

    /// <summary>An earlier attempt of the same request switched transport, so this one stays on the fallback.</summary>
    public bool UsesFallbackTransport { get; set; }

    public bool IsFirstFallbackAttempt { get; set; }

    public void CapturePromptCacheKeyHash(string? promptCacheKeyHash)
    {
        PromptCacheKeyHash = NormalizeHash(promptCacheKeyHash);
    }

    public void CaptureTransportResponse(
        int? statusCode,
        string? requestId,
        string? sessionIdHash,
        string? threadIdHash,
        string? promptCacheKeyHash)
    {
        StatusCode = statusCode;
        RequestId = NormalizeOptional(requestId);
        SessionIdHash = NormalizeOptional(sessionIdHash);
        ThreadIdHash = NormalizeOptional(threadIdHash);
        PromptCacheKeyHash ??= NormalizeHash(promptCacheKeyHash);
    }

    private static string? NormalizeOptional(string? value)
    {
        var trimmed = value?.Trim();
        return string.IsNullOrWhiteSpace(trimmed) ? null : trimmed;
    }

    private static string? NormalizeHash(string? value)
    {
        var normalized = NormalizeOptional(value);
        return normalized?.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase) == true
            ? normalized["sha256:".Length..]
            : normalized;
    }
}

public sealed class ModelStreamRetryState
{
    private int _attemptNumber;
    private int? _firstFallbackAttempt;
    private int _retries;

    public bool HasRetried => _retries > 0 || _firstFallbackAttempt.HasValue;
    private bool FallbackPending => _firstFallbackAttempt == _attemptNumber + 1;

    public bool CanRetry(int limit) => FallbackPending || _retries < limit;

    public async Task NotifyAndWaitAsync(ProviderFailure failure, Exception exception, int limit, CancellationToken ct)
    {
        var runtime = ModelStreamRetryRuntimeScope.Current;
        if (failure.RetryDeadline is not null || failure.ResetsAt is not null)
            runtime?.NotifyRetryDeadline?.Invoke(failure);

        if (FallbackPending)
        {
            if (failure.RetryDeadline is not null)
                await ProviderFailureCapture.WaitForRetryAsync(failure, 1, ct).ConfigureAwait(false);
            return;
        }

        var retry = ++_retries;
        runtime?.NotifyRetry(new ModelStreamRetryNotification(retry, limit, exception, failure));
        await ProviderFailureCapture.WaitForRetryAsync(failure, retry, ct).ConfigureAwait(false);
    }

    public IDisposable BeginAttempt()
    {
        var scope = ModelStreamAttemptRuntimeScope.Begin(++_attemptNumber);
        var attempt = ModelStreamAttemptRuntimeScope.Current!;
        attempt.UsesFallbackTransport = _firstFallbackAttempt.HasValue;
        attempt.IsFirstFallbackAttempt = _firstFallbackAttempt == _attemptNumber;
        return scope;
    }

    public bool TrySwitchTransport(ModelStreamAttemptRuntimeContext attempt)
    {
        if (_firstFallbackAttempt.HasValue || attempt.SwitchToFallbackTransport?.Invoke() != true)
            return false;

        _firstFallbackAttempt = _attemptNumber + 1;
        _retries = 0;
        return true;
    }
}

public static class ModelStreamAttemptRuntimeScope
{
    private static readonly AsyncLocal<Scope?> CurrentScope = new();

    public static ModelStreamAttemptRuntimeContext? Current => CurrentScope.Value?.Attempt;

    public static ModelStreamRetryState? SamplingRequest => CurrentScope.Value?.Request;

    internal static IDisposable Suppress() => new Scope();

    internal static IDisposable UseSamplingRequest(ModelStreamRetryState request) => new Scope(Current, request);

    public static IDisposable Begin(int attemptNumber) => new Scope(new ModelStreamAttemptRuntimeContext(attemptNumber));

    private sealed class Scope : IDisposable
    {
        private readonly Scope? _previous = CurrentScope.Value;

        public Scope(ModelStreamAttemptRuntimeContext? attempt = null, ModelStreamRetryState? request = null)
        {
            Attempt = attempt;
            Request = request;
            CurrentScope.Value = this;
        }

        public ModelStreamAttemptRuntimeContext? Attempt { get; }
        public ModelStreamRetryState? Request { get; }

        public void Dispose() => CurrentScope.Value = _previous;
    }
}
