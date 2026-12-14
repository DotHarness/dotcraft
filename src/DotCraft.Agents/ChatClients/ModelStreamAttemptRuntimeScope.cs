namespace DotCraft.Agents;

public sealed class ModelStreamAttemptRuntimeContext(int attemptNumber)
{
    public int AttemptNumber { get; } = attemptNumber;

    public int? StatusCode { get; private set; }

    public string? RequestId { get; private set; }

    public string? SessionIdHash { get; private set; }

    public string? ThreadIdHash { get; private set; }

    public string? PromptCacheKeyHash { get; private set; }

    /// <summary>Set by a transport that can retry over a fallback; returns whether this call switched it.</summary>
    public Func<bool>? SwitchToFallbackTransport { get; set; }

    /// <summary>An earlier attempt of the same request switched transport, so this one stays on the fallback.</summary>
    public bool UsesFallbackTransport { get; set; }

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

/// <summary>The retry attempt a request belongs to; a provider records its transport result on it.</summary>
public static class ModelStreamAttemptRuntimeScope
{
    private static readonly AsyncLocal<ModelStreamAttemptRuntimeContext?> CurrentContext = new();

    public static ModelStreamAttemptRuntimeContext? Current => CurrentContext.Value;

    internal static IDisposable Suppress()
    {
        var previous = CurrentContext.Value;
        CurrentContext.Value = null;
        return new Scope(previous);
    }

    public static IDisposable Begin(int attemptNumber)
    {
        var previous = CurrentContext.Value;
        CurrentContext.Value = new ModelStreamAttemptRuntimeContext(attemptNumber);
        return new Scope(previous);
    }

    private sealed class Scope(ModelStreamAttemptRuntimeContext? previous) : IDisposable
    {
        public void Dispose() => CurrentContext.Value = previous;
    }
}
