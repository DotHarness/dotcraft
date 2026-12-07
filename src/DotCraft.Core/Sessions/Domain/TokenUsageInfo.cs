namespace DotCraft.Sessions;

/// <summary>
/// Accumulated token usage for a Turn.
/// </summary>
public sealed record TokenUsageInfo
{
    public long InputTokens { get; init; }

    public long OutputTokens { get; init; }

    public long CachedInputTokens { get; init; }

    public long CacheWriteInputTokens { get; init; }

    public long FreshInputTokens => Math.Max(0, InputTokens - CachedInputTokens - CacheWriteInputTokens);

    public long NonCachedInputTokens => Math.Max(0, InputTokens - CachedInputTokens);

    public long ReasoningOutputTokens { get; init; }

    public int LlmCallCount { get; init; }

    public double CacheHitRate => InputTokens > 0
        ? CachedInputTokens / (double)InputTokens
        : 0;

    public long TotalTokens { get; init; }

    /// <summary>Model of the Turn's last main-agent response; set only on a Turn's final usage.</summary>
    public string? Model { get; init; }

    public string? ReasoningEffort { get; init; }

    /// <summary>The main agent's cost in USD, or null when unpriced; set only on a Turn's final usage.</summary>
    public decimal? CostUsd { get; init; }

    public static TokenUsageInfo operator +(TokenUsageInfo a, TokenUsageInfo b) =>
        new()
        {
            InputTokens = a.InputTokens + b.InputTokens,
            OutputTokens = a.OutputTokens + b.OutputTokens,
            CachedInputTokens = a.CachedInputTokens + b.CachedInputTokens,
            CacheWriteInputTokens = a.CacheWriteInputTokens + b.CacheWriteInputTokens,
            ReasoningOutputTokens = a.ReasoningOutputTokens + b.ReasoningOutputTokens,
            LlmCallCount = a.LlmCallCount + b.LlmCallCount,
            TotalTokens = a.TotalTokens + b.TotalTokens
        };
}
