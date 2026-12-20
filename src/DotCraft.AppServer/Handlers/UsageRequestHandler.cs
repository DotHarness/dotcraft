using DotCraft.Tracing;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

/// <summary>Handles the <c>usage/*</c> and <c>profile/insights</c> wire methods.</summary>
internal sealed class UsageRequestHandler(
    UsageAnalyticsService? usageAnalytics) : IAppServerDomainHandler
{
    private const int DefaultThreadLimit = 5;

    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Protocol.AppServer.AppServerRpc.UsageSummary, HandleUsageSummaryAsync);
        table.Map(Protocol.AppServer.AppServerRpc.UsageHistory, HandleUsageHistoryAsync);
        table.Map(Protocol.AppServer.AppServerRpc.UsageThreads, HandleUsageThreadsAsync);
        table.Map(Protocol.AppServer.AppServerRpc.UsageThread, HandleUsageThreadAsync);
        table.Map(Protocol.AppServer.AppServerRpc.ProfileInsights, HandleProfileInsightsAsync);
    }

    private Task<AppServerTypedResult<Contract.UsageSummaryResult>> HandleUsageSummaryAsync(
        AppServerTypedRequest<Contract.UsageSummaryParams> request,
        CancellationToken ct)
    {
        var analytics = RequireAnalytics(Protocol.AppServer.AppServerMethodNames.UsageSummary);
        _ = ct;
        var p = request.Params;
        var range = ParseRange(p.From, p.To, p.TzOffsetMinutes);
        var s = analytics.GetSummary(range);

        return Task.FromResult(AppServerTypedResult<Contract.UsageSummaryResult>.FromResult(new Contract.UsageSummaryResult
        {
            SessionCount = s.ThreadCount,
            TotalRequests = s.TotalRequests,
            TotalResponses = s.TotalResponses,
            TotalToolCalls = s.TotalToolCalls,
            TotalErrors = s.TotalErrors,
            TotalContextCompactions = s.TotalContextCompactions,
            TotalInputTokens = s.TotalInputTokens,
            TotalOutputTokens = s.TotalOutputTokens,
            TotalCachedInputTokens = s.TotalCachedInputTokens,
            TotalCacheWriteInputTokens = s.TotalCacheWriteInputTokens,
            TotalFreshInputTokens = s.TotalFreshInputTokens,
            TotalNonCachedInputTokens = s.TotalNonCachedInputTokens,
            TotalReasoningOutputTokens = s.TotalReasoningOutputTokens,
            TotalCostUsd = s.TotalCostUsd,
            UnpricedTurns = s.UnpricedTurns,
            TotalToolDurationMs = s.TotalToolDurationMs,
            AvgToolDurationMs = s.AvgToolDurationMs,
            MaxToolDurationMs = s.MaxToolDurationMs,
            CacheHitRate = s.CacheHitRate,
            TotalTokens = s.TotalTokens
        }));
    }

    private Task<AppServerTypedResult<Contract.UsageHistoryResult>> HandleUsageHistoryAsync(
        AppServerTypedRequest<Contract.UsageHistoryParams> request,
        CancellationToken ct)
    {
        var analytics = RequireAnalytics(Protocol.AppServer.AppServerMethodNames.UsageHistory);
        _ = ct;
        var p = request.Params;

        var metricName = p.Metric.IsSet ? p.Metric.Value : null;
        if (!UsageAnalyticsNames.TryParseMetric(metricName, out var metric))
            throw AppServerErrors.InvalidParams("'metric' must be one of tokens, turns, requests, cost, toolCalls, skillUses, errors.");

        var groupByName = p.GroupBy.IsSet ? p.GroupBy.Value : null;
        if (!UsageAnalyticsNames.TryParseDimension(groupByName, out var groupBy))
            throw AppServerErrors.InvalidParams("'groupBy' must be one of none, tokenType, surface, model, reasoning, speed, toolSource, tool, skill.");
        if (!UsageAnalyticsNames.IsSupported(metric, groupBy))
            throw AppServerErrors.InvalidParams($"'{metricName}' cannot be grouped by '{groupByName}'.");

        var topLimit = Math.Clamp(
            p.TopLimit.IsSet ? p.TopLimit.Value ?? UsageHistoryQuery.DefaultTopLimit : UsageHistoryQuery.DefaultTopLimit,
            1,
            UsageHistoryQuery.MaxTopLimit);
        var range = ParseRange(p.From, p.To, p.TzOffsetMinutes);
        var startedByThreadId = p.StartedByThreadId.IsSet ? p.StartedByThreadId.Value : null;
        if (startedByThreadId is not null && metric is (UsageMetric.ToolCalls or UsageMetric.SkillUses or UsageMetric.Errors))
            throw AppServerErrors.InvalidParams($"'startedByThreadId' does not apply to '{metricName}'.");
        var history = analytics.GetHistory(new UsageHistoryQuery(metric, groupBy, range, topLimit, startedByThreadId));

        return Task.FromResult(AppServerTypedResult<Contract.UsageHistoryResult>.FromResult(new Contract.UsageHistoryResult
        {
            Unit = history.Unit,
            GroupBy = UsageAnalyticsNames.ToWire(history.GroupBy),
            Days = history.Days
                .Select(day => new Contract.UsageHistoryDay
                {
                    Date = day.Date.ToString("yyyy-MM-dd"),
                    Total = day.Total,
                    Values = day.Values
                        .Select(value => new Contract.UsageHistoryValue { Key = value.Key, Value = value.Value })
                        .ToList()
                })
                .ToList(),
            Series = history.Series
                .Select(series => new Contract.UsageHistorySeries { Key = series.Key, Total = series.Total })
                .ToList()
        }));
    }

    private Task<AppServerTypedResult<Contract.UsageThreadsResult>> HandleUsageThreadsAsync(
        AppServerTypedRequest<Contract.UsageThreadsParams> request,
        CancellationToken ct)
    {
        var analytics = RequireAnalytics(Protocol.AppServer.AppServerMethodNames.UsageThreads);
        _ = ct;
        var p = request.Params;
        var range = ParseRange(p.From, p.To, p.TzOffsetMinutes);
        var startedByThreadId = p.StartedByThreadId.IsSet ? p.StartedByThreadId.Value : null;
        var requestedLimit = p.Limit.IsSet ? p.Limit.Value : null;
        if (startedByThreadId is null)
            requestedLimit ??= DefaultThreadLimit;

        var threads = analytics.GetTopThreads(range, requestedLimit, startedByThreadId);
        return Task.FromResult(AppServerTypedResult<Contract.UsageThreadsResult>.FromResult(new Contract.UsageThreadsResult
        {
            Threads = threads
                .Select(thread => new Contract.UsageThreadRow
                {
                    WorkspacePath = thread.WorkspacePath,
                    ThreadId = thread.ThreadId,
                    Title = thread.Title == null ? default : Protocol.Optional<string?>.FromValue(thread.Title),
                    OriginChannel = thread.OriginChannel,
                    LastActiveAt = UsageDateRange.FormatTimestamp(thread.LastActiveAt),
                    Turns = thread.Turns,
                    TotalTokens = thread.TotalTokens,
                    InputTokens = thread.InputTokens,
                    OutputTokens = thread.OutputTokens,
                    CachedInputTokens = thread.CachedInputTokens,
                    CacheHitRate = thread.CacheHitRate,
                    CostUsd = OptionalCost(thread.CostUsd),
                    Archived = thread.Archived
                })
                .ToList()
        }));
    }

    private Task<AppServerTypedResult<Contract.UsageThreadResult>> HandleUsageThreadAsync(
        AppServerTypedRequest<Contract.UsageThreadParams> request,
        CancellationToken ct)
    {
        var analytics = RequireAnalytics(Protocol.AppServer.AppServerMethodNames.UsageThread);
        _ = ct;
        var threadId = request.Params.ThreadId.IsSet ? request.Params.ThreadId.Value?.Trim() : null;
        if (string.IsNullOrEmpty(threadId))
            throw AppServerErrors.InvalidParams("'threadId' is required.");

        var workspacePath = request.Params.WorkspacePath.IsSet ? request.Params.WorkspacePath.Value?.Trim() : null;
        if (string.IsNullOrEmpty(workspacePath) || !Path.IsPathFullyQualified(workspacePath))
            throw AppServerErrors.InvalidParams("'workspacePath' must be an absolute workspace path.");
        var usage = analytics.GetThreadUsage(workspacePath, threadId);
        return Task.FromResult(AppServerTypedResult<Contract.UsageThreadResult>.FromResult(new Contract.UsageThreadResult
        {
            WorkspacePath = usage.WorkspacePath,
            ThreadId = usage.ThreadId,
            Turns = usage.Turns,
            TotalTokens = usage.TotalTokens,
            InputTokens = usage.InputTokens,
            OutputTokens = usage.OutputTokens,
            CachedInputTokens = usage.CachedInputTokens,
            CacheHitRate = usage.CacheHitRate,
            CostUsd = OptionalCost(usage.CostUsd),
            Groups = usage.Groups
                .Select(group => new Contract.UsageThreadGroup
                {
                    Model = OptionalText(group.Model),
                    ReasoningEffort = OptionalText(group.ReasoningEffort),
                    Speed = OptionalText(group.Speed),
                    Turns = group.Turns,
                    TotalTokens = group.TotalTokens,
                    InputTokens = group.InputTokens,
                    OutputTokens = group.OutputTokens,
                    CachedInputTokens = group.CachedInputTokens,
                    CostUsd = OptionalCost(group.CostUsd)
                })
                .ToList()
        }));
    }

    private static Protocol.Optional<string?> OptionalText(string? value) =>
        string.IsNullOrEmpty(value) ? default : Protocol.Optional<string?>.FromValue(value);

    private static Protocol.Optional<double?> OptionalCost(double? value) =>
        value is null ? default : Protocol.Optional<double?>.FromValue(value);

    private Task<AppServerTypedResult<Contract.ProfileInsightsResult>> HandleProfileInsightsAsync(
        AppServerTypedRequest<Contract.ProfileInsightsParams> request,
        CancellationToken ct)
    {
        var analytics = RequireAnalytics(Protocol.AppServer.AppServerMethodNames.ProfileInsights);
        var p = request.Params;
        var insights = analytics.GetProfileInsights(
            p.TopSkills.IsSet ? p.TopSkills.Value ?? 5 : 5,
            p.TzOffsetMinutes.IsSet ? p.TzOffsetMinutes.Value ?? 0 : 0);
        return Task.FromResult(AppServerTypedResult<Contract.ProfileInsightsResult>.FromResult(new Contract.ProfileInsightsResult
        {
            LifetimeTokens = insights.LifetimeTokens,
            PeakDailyTokens = insights.PeakDailyTokens,
            CurrentStreakDays = insights.CurrentStreakDays,
            LongestStreakDays = insights.LongestStreakDays,
            TopModel = ToRankedMetric(insights.TopModel),
            TopReasoning = ToRankedMetric(insights.TopReasoning),
            SkillsExplored = insights.DistinctSkillCount,
            TotalSkillsUsed = insights.TotalSkillCount,
            TotalThreads = insights.TotalThreads,
            LongestTaskMs = insights.LongestTaskMs,
            Skills = insights.TopSkills.Select(MapSkillUsage).ToList()
        }));
    }

    private UsageAnalyticsService RequireAnalytics(string method) =>
        usageAnalytics ?? throw AppServerErrors.MethodNotFound(method);

    private static Contract.SkillUsage MapSkillUsage(SkillUsageBucket bucket)
    {
        var pluginId = ToolUsageSource.PluginIdOf(bucket.ToolSource);
        return new Contract.SkillUsage
        {
            Name = bucket.Name,
            Count = bucket.Count,
            PluginId = pluginId == null ? default : Protocol.Optional<string?>.FromValue(pluginId)
        };
    }

    private static Protocol.Optional<Contract.RankedMetric?> ToRankedMetric(RankedUsage? usage) =>
        usage == null
            ? default
            : Protocol.Optional<Contract.RankedMetric?>.FromValue(
                new Contract.RankedMetric { Key = usage.Key, Count = usage.Count, Total = usage.Total });

    private static UsageDateRange ParseRange(
        Protocol.Optional<string?> from,
        Protocol.Optional<string?> to,
        Protocol.Optional<int?> tzOffsetMinutes) =>
        UsageDateRange.Create(
            ParseUsageDate(from.IsSet ? from.Value : null, "from"),
            ParseUsageDate(to.IsSet ? to.Value : null, "to"),
            tzOffsetMinutes.IsSet ? tzOffsetMinutes.Value : null);

    private static DateOnly? ParseUsageDate(string? value, string field)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;
        if (!DateOnly.TryParseExact(value.Trim(), "yyyy-MM-dd", out var date))
            throw AppServerErrors.InvalidParams($"'{field}' must be a 'YYYY-MM-DD' date.");
        return date;
    }
}
