using System.Text.Json;
using Domain = DotCraft.Sessions;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions.Wire;
using ContextUsageSnapshot = DotCraft.Sessions.Wire.ContextUsageSnapshot;

namespace DotCraft.AppServer;

internal static class ThreadContractMapper
{
    public static Contract.ThreadSummary ToContract(Domain.ThreadSummary value) => new()
    {
        Id = value.Id,
        UserId = value.UserId,
        Status = WireString(value.Status),
        DisplayName = value.DisplayName,
        WorkspacePath = value.WorkspacePath,
        OriginChannel = value.OriginChannel,
        ChannelContext = value.ChannelContext,
        Source = ToContract(value.Source),
        ForkedFromId = value.ForkedFromId,
        AttachedToThreadId = value.AttachedToThreadId,
        Ephemeral = value.Ephemeral,
        Worktree = Protocol.Optional<Contract.ThreadWorktreeInfo?>.FromValue(
            value.Worktree is null ? null : WorktreeContractMapper.ToContract(value.Worktree)),
        GitInfo = value.GitInfo is null
            ? default
            : Protocol.Optional<Contract.ThreadGitInfo>.FromValue(ToContract(value.GitInfo)),
        CreatedAt = value.CreatedAt,
        LastActiveAt = value.LastActiveAt,
        TurnCount = value.TurnCount,
        Runtime = value.Runtime is null ? null : ToContract(value.Runtime),
        Goal = value.Goal is null ? null : ToContract(value.Goal),
        OriginPresentation = value.OriginPresentation is null ? null : ToContract(value.OriginPresentation),
        Metadata = value.Metadata,
        Turns = null
    };

    public static Contract.ThreadGitInfo ToContract(Domain.ThreadGitInfo value) => new()
    {
        Branch = value.Branch is null ? default : Protocol.Optional<string>.FromValue(value.Branch),
        OriginUrl = value.OriginUrl is null ? default : Protocol.Optional<string>.FromValue(value.OriginUrl)
    };

    public static Contract.ThreadSource ToContract(Domain.ThreadSource value) => new()
    {
        Kind = value.Kind,
        SpawnedFromThreadId = value.SpawnedFromThreadId,
        SubAgent = value.SubAgent is null ? null : ToContract(value.SubAgent)
    };

    private static Contract.SubAgentThreadSource ToContract(Domain.SubAgentThreadSource value) => new()
    {
        ParentThreadId = value.ParentThreadId,
        ParentTurnId = value.ParentTurnId,
        SpawnCallId = value.SpawnCallId,
        RootThreadId = value.RootThreadId,
        Depth = value.Depth,
        AgentPath = value.AgentPath,
        TaskName = value.TaskName,
        AgentNickname = value.AgentNickname,
        AgentRole = value.AgentRole
    };

    private static Contract.ThreadRuntimeState ToContract(Domain.ThreadSummaryRuntime value) => new()
    {
        Running = value.Running,
        ActiveTurnId = OmitIfNull(value.ActiveTurnId),
        ActiveTurnStartedAt = value.ActiveTurnStartedAt is null
            ? default
            : Protocol.Optional<DateTimeOffset?>.FromValue(value.ActiveTurnStartedAt),
        WaitingOnApproval = value.WaitingOnApproval,
        WaitingOnInput = value.WaitingOnInput,
        WaitingOnPlanConfirmation = value.WaitingOnPlanConfirmation,
        Busy = value.Busy,
        MaintenanceKind = OmitIfNull(value.MaintenanceKind),
        QueuePaused = value.QueuePaused,
        HasBackgroundWork = value.HasBackgroundWork,
        WaitingOnTerminal = value.WaitingOnTerminal
    };

    public static Contract.ThreadGoal ToContract(Domain.ThreadGoalSnapshot value) => new()
    {
        ThreadId = value.ThreadId,
        Objective = value.Objective,
        Status = value.Status,
        TokenBudget = Protocol.Optional<long?>.FromValue(value.TokenBudget),
        TokensUsed = value.TokensUsed,
        TimeUsedSeconds = value.TimeUsedSeconds,
        CreatedAt = value.CreatedAt,
        UpdatedAt = value.UpdatedAt
    };

    public static Contract.ThreadTokenUsageUpdatedNotification ToContract(Domain.ThreadTokenUsageUpdate value) => new()
    {
        ThreadId = value.ThreadId,
        TurnId = value.TurnId,
        TokenUsage = new Contract.ThreadTokenUsage
        {
            Total = ToBreakdown(value.Total),
            Last = ToBreakdown(value.Last),
            ModelContextWindow = OmitIfNull(value.ModelContextWindow)
        }
    };

    private static Contract.TokenUsageBreakdown ToBreakdown(Domain.TokenUsageInfo value) => new()
    {
        TotalTokens = value.InputTokens + value.OutputTokens,
        InputTokens = value.InputTokens,
        CachedInputTokens = value.CachedInputTokens,
        CacheWriteInputTokens = value.CacheWriteInputTokens,
        OutputTokens = value.OutputTokens,
        ReasoningOutputTokens = value.ReasoningOutputTokens
    };

    public static Contract.ContextUsageSnapshot ToContract(ContextUsageSnapshot value) => new()
    {
        Tokens = value.Tokens,
        ContextWindow = value.ContextWindow,
        AutoContextWindow = value.AutoContextWindow,
        AutoCompactThreshold = value.AutoCompactThreshold,
        WarningThreshold = value.WarningThreshold,
        ErrorThreshold = value.ErrorThreshold,
        PercentLeft = value.PercentLeft,
        Source = OmitIfNull(value.Source),
        IsEstimate = value.IsEstimate
    };

    public static Contract.ContextUsageBreakdown ToContract(ContextUsageBreakdown value) => new()
    {
        ContextUsage = ToContract(value.ContextUsage),
        Categories = value.Categories
            .Select(static category => new Contract.ContextUsageCategory
            {
                Id = category.Id,
                Tokens = category.Tokens,
                OnDemand = category.OnDemand,
                Items = category.Items is { } items
                    ? Protocol.Optional<IReadOnlyList<Contract.ContextUsageItem>>.FromValue(items
                        .Select(static item => new Contract.ContextUsageItem { Name = item.Name, Tokens = item.Tokens })
                        .ToArray())
                    : default
            })
            .ToArray()
    };

    public static Contract.ThreadOriginPresentation ToContract(
        Domain.ThreadOriginPresentationSnapshot value) => new()
    {
        SourceId = value.SourceId,
        DisplayName = value.DisplayName,
        Icon = value.Icon,
        SubjectId = value.SubjectId,
        SubjectKind = value.SubjectKind
    };

    public static Contract.TurnInitiatorContext ToContract(Domain.TurnInitiatorContext value) => new()
    {
        ChannelName = value.ChannelName,
        UserId = value.UserId,
        UserName = value.UserName,
        UserRole = value.UserRole,
        ChannelContext = value.ChannelContext,
        GroupId = value.GroupId
    };

    public static Contract.SessionPlan ToContract(SessionWirePlan value) => new()
    {
        Title = value.Title,
        Overview = value.Overview,
        Content = value.Content,
        Intro = value.Intro,
        Todos = value.Todos.Select(static todo => new Contract.SessionPlanTodo
        {
            Id = todo.Id,
            Content = todo.Content,
            Priority = todo.Priority,
            Status = todo.Status
        }).ToArray()
    };

    private static string WireString<T>(T value) where T : struct, Enum =>
        JsonSerializer.SerializeToElement(value, SessionWireJsonOptions.Default).GetString()
        ?? throw new JsonException($"Could not serialize wire enum {typeof(T).Name}.");

    private static Protocol.Optional<T?> OmitIfNull<T>(T? value) =>
        value is null ? default : Protocol.Optional<T?>.FromValue(value);
}
