using System.Text.Json;
using DotCraft.Protocol;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;

namespace DotCraft.AppServer;

/// <summary>
/// Projects between executable contract DTOs and the existing AppServer domain wire models while
/// retaining extension properties that are not yet modeled by the initial contract slice.
/// </summary>
public static class AppServerContractMapper
{



    public static Contract.TokenUsageInfo ToContract(TokenUsageInfo value) => new()
    {
        InputTokens = value.InputTokens,
        OutputTokens = value.OutputTokens,
        CachedInputTokens = value.CachedInputTokens,
        CacheWriteInputTokens = value.CacheWriteInputTokens,
        FreshInputTokens = value.FreshInputTokens,
        NonCachedInputTokens = value.NonCachedInputTokens,
        ReasoningOutputTokens = value.ReasoningOutputTokens,
        LlmCallCount = value.LlmCallCount,
        CacheHitRate = value.CacheHitRate,
        TotalTokens = value.TotalTokens,
        Model = value.Model is { } model ? Protocol.Optional<string?>.FromValue(model) : default,
        ReasoningEffort = value.ReasoningEffort is { } effort ? Protocol.Optional<string?>.FromValue(effort) : default,
        CostUsd = value.CostUsd is { } cost ? Protocol.Optional<double?>.FromValue((double)cost) : default
    };

    /// <summary>Projects the complete public Session Wire thread shape into Contracts.</summary>
    public static Contract.SessionThread ToContract(SessionWireThread value) => new()
    {
        Id = value.Id,
        SessionId = value.SessionId,
        WorkspacePath = value.WorkspacePath,
        Cwd = value.Cwd,
        RuntimeWorkspaceRoots = value.RuntimeWorkspaceRoots,
        EffectiveWorkspacePath = value.EffectiveWorkspacePath,
        Path = value.Path,
        ForkedFromId = value.ForkedFromId,
        AttachedToThreadId = value.AttachedToThreadId,
        ParentThreadId = value.ParentThreadId,
        Ephemeral = value.Ephemeral,
        Worktree = value.Worktree is null ? null : WorktreeContractMapper.ToContract(value.Worktree),
        GitInfo = value.GitInfo is null ? null : ThreadContractMapper.ToContract(value.GitInfo),
        UserId = value.UserId,
        OriginChannel = value.OriginChannel,
        ChannelContext = value.ChannelContext,
        DisplayName = value.DisplayName,
        Source = ThreadContractMapper.ToContract(value.Source),
        Status = WireString(value.Status),
        CreatedAt = value.CreatedAt,
        LastActiveAt = value.LastActiveAt,
        HistoryMode = WireString(value.HistoryMode),
        Configuration = value.Configuration is null ? null : ThreadConfigurationContractMapper.ToContract(value.Configuration),
        Metadata = value.Metadata,
        Runtime = ToContract(value.Runtime),
        QueuedInputs = TurnContractMapper.ToContract(value.QueuedInputs),
        Goal = value.Goal is null ? null : ThreadContractMapper.ToContract(value.Goal),
        OriginPresentation = value.OriginPresentation is null ? null : ThreadContractMapper.ToContract(value.OriginPresentation),
        Turns = value.Turns?.Select(turn => ToContract(turn)).ToArray(),
        Plan = value.Plan is null ? null : ThreadContractMapper.ToContract(value.Plan),
        ContextUsage = value.ContextUsage is null ? null : ThreadContractMapper.ToContract(value.ContextUsage),
        ReadState = value.ReadState is null ? null : ToContract(value.ReadState)
    };

    /// <summary>Projects the complete public Session Wire turn shape into Contracts.</summary>
    public static Contract.SessionTurn ToContract(SessionWireTurn value, string? itemsView = null, int? itemCount = null) => new()
    {
        ItemsView = itemsView,
        ItemCount = itemCount,
        Id = value.Id,
        ThreadId = value.ThreadId,
        Status = WireString(value.Status),
        StartedAt = value.StartedAt,
        CompletedAt = value.CompletedAt,
        TokenUsage = value.TokenUsage is null ? null : ToContract(value.TokenUsage),
        Error = value.Error,
        ProviderError = value.ProviderError,
        HttpStatus = value.HttpStatus,
        OriginChannel = value.OriginChannel,
        Initiator = value.Initiator is null ? null : ThreadContractMapper.ToContract(value.Initiator),
        TurnTrigger = value.TurnTrigger,
        ParentThreadId = value.ParentThreadId,
        ParentTurnId = value.ParentTurnId,
        RootThreadId = value.RootThreadId,
        RootTurnId = value.RootTurnId,
        Items = value.Items?.Select(ToContract).ToArray()
    };

    public static Contract.ThreadRuntimeState ToContract(SessionRuntimeSnapshot value) => new()
    {
        Running = value.Running,
        ActiveTurnId = value.ActiveTurnId is null
            ? default
            : Optional<string?>.FromValue(value.ActiveTurnId),
        ActiveTurnStartedAt = value.ActiveTurnStartedAt is null
            ? default
            : Optional<DateTimeOffset?>.FromValue(value.ActiveTurnStartedAt),
        WaitingOnApproval = value.WaitingOnApproval,
        WaitingOnInput = value.WaitingOnInput,
        WaitingOnPlanConfirmation = value.WaitingOnPlanConfirmation,
        Busy = value.Busy,
        MaintenanceKind = value.MaintenanceKind is null
            ? default
            : Optional<string?>.FromValue(value.MaintenanceKind),
        QueuePaused = value.QueuePaused,
        HasBackgroundWork = value.HasBackgroundWork,
        WaitingOnTerminal = value.WaitingOnTerminal
    };

    /// <summary>Projects the complete public Session Wire item shape into Contracts.</summary>
    public static Contract.SessionItem ToContract(SessionWireItem value) => new()
    {
        Id = value.Id,
        TurnId = value.TurnId,
        Type = WireString(value.Type),
        Status = WireString(value.Status),
        CreatedAt = value.CreatedAt,
        CompletedAt = value.CompletedAt,
        InvocationOrigin = value.InvocationOrigin,
        InvocationSourceId = value.InvocationSourceId,
        PayloadKind = value.PayloadKind,
        Payload = value.Payload is null
            ? default
            : Optional<JsonElement?>.FromValue(JsonSerializer.SerializeToElement(
                value.Payload,
                value.Payload.GetType(),
                SessionWireJsonOptions.Default))
    };

    public static Contract.ThreadGoal ToContract(ThreadGoalSnapshot value) =>
        ThreadContractMapper.ToContract(value);

    public static Contract.ThreadReadState ToContract(ThreadReadState value) => new()
    {
        FirstUnread = value.FirstUnread switch
        {
            null => null,
            { TurnId: { } turnId } => new Contract.ThreadFirstUnreadTurn { TurnId = turnId },
            _ => new Contract.ThreadFirstUnreadThreadStart()
        },
        Revision = value.Revision
    };

    private static string WireString<T>(T value) where T : struct, Enum =>
        JsonSerializer.SerializeToElement(value, SessionWireJsonOptions.Default).GetString()
        ?? throw new JsonException($"Could not serialize wire enum {typeof(T).Name}.");

}
