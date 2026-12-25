using System.Text;
using DotCraft.Memory;
using Microsoft.Extensions.AI;

namespace DotCraft.Sessions.Wire;

/// <summary>
/// Maps persisted Session Core models into wire DTOs.
/// </summary>
public static class SessionWireMapper
{
    public static SessionWirePlan ToWire(this StructuredPlan plan) => new()
    {
        Title = plan.Title,
        Overview = plan.Overview,
        Content = plan.Content,
        Intro = plan.Intro,
        Todos = plan.Todos.Select(todo => new SessionWirePlanTodo
        {
            Id = todo.Id,
            Content = todo.Content,
            Priority = todo.Priority,
            Status = todo.Status
        }).ToList()
    };

    /// <summary>
    /// Maps a thread into the wire DTO without turn history.
    /// Equivalent to <c>thread.ToWire(includeTurns: false)</c>.
    /// History query handlers serialize turns and items separately.
    /// </summary>
    public static SessionWireThread ToWire(this SessionThread thread) =>
        thread.ToWire(includeTurns: false);

    /// <summary>
    /// Maps a thread into the wire DTO using the resolved workspace data directory for its rollout path.
    /// </summary>
    public static SessionWireThread ToWire(this SessionThread thread, string dataPath, bool includeTurns = false)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(dataPath);
        return ToWireCore(thread, includeTurns, dataPath);
    }

    /// <summary>
    /// Maps a thread into the wire DTO, optionally including turn history.
    /// </summary>
    public static SessionWireThread ToWire(this SessionThread thread, bool includeTurns) =>
        ToWireCore(thread, includeTurns, dataPath: null);

    private static SessionWireThread ToWireCore(SessionThread thread, bool includeTurns, string? dataPath)
    {
        var workspace = ThreadWorkspaceResolver.Resolve(thread);
        return new()
        {
            Id = thread.Id,
            SessionId = thread.Id,
            WorkspacePath = thread.WorkspacePath,
            Cwd = workspace.Cwd,
            RuntimeWorkspaceRoots = workspace.RuntimeWorkspaceRoots,
            EffectiveWorkspacePath = workspace.Cwd,
            Path = ResolveThreadPath(thread, dataPath),
            ForkedFromId = thread.ForkedFromId,
            AttachedToThreadId = CacheSharingFork.AttachedToThreadId(thread.ForkedFromId, thread.Metadata),
            ParentThreadId = thread.Source.SubAgent?.ParentThreadId,
            Ephemeral = thread.Ephemeral,
            Worktree = thread.Worktree,
            GitInfo = thread.GitInfo,
            UserId = thread.UserId,
            OriginChannel = thread.OriginChannel,
            ChannelContext = thread.ChannelContext,
            DisplayName = thread.DisplayName,
            Source = thread.Source,
            Status = thread.Status,
            CreatedAt = thread.CreatedAt,
            LastActiveAt = thread.LastActiveAt,
            HistoryMode = thread.HistoryMode,
            Configuration = thread.Configuration,
            Metadata = BuildThreadMetadata(thread),
            Runtime = ThreadSummaryRuntime.FromThread(thread).ToWireRuntimeState(),
            QueuedInputs = thread.QueuedInputs.ToList(),
            Turns = includeTurns ? thread.Turns.Select(t => t.ToWire(includeItems: true)).ToList() : null
        };
    }

    private static string? ResolveThreadPath(SessionThread thread, string? dataPath)
    {
        if (thread.Ephemeral || string.IsNullOrWhiteSpace(dataPath) || string.IsNullOrWhiteSpace(thread.Id))
            return null;

        var bucket = thread.Status == ThreadStatus.Archived ? "archived" : "active";
        var safe = string.Concat(thread.Id.Split(Path.GetInvalidFileNameChars()));
        var plain = Path.Combine(dataPath, "threads", bucket, $"{safe}.jsonl");
        if (!File.Exists(plain))
        {
            var compressed = plain + ".gz";
            if (File.Exists(compressed))
                return compressed;
        }
        return plain;
    }

    private static Dictionary<string, string> BuildThreadMetadata(SessionThread thread)
    {
        var metadata = new Dictionary<string, string>(thread.Metadata);
        if (!string.IsNullOrWhiteSpace(thread.Configuration?.AgentBuilderTargetId)
            && !metadata.ContainsKey(ThreadVisibility.InternalMetadataKey))
        {
            metadata[ThreadVisibility.InternalMetadataKey] = ThreadVisibility.AgentBuilderInternalValue;
        }

        return metadata;
    }

    /// <summary>
    /// Maps a protocol runtime snapshot into the AppServer wire runtime shape.
    /// </summary>
    public static SessionRuntimeSnapshot ToWireRuntimeState(this ThreadSummaryRuntime runtime) => new()
    {
        Running = runtime.Running,
        ActiveTurnId = runtime.ActiveTurnId,
        ActiveTurnStartedAt = runtime.ActiveTurnStartedAt,
        WaitingOnApproval = runtime.WaitingOnApproval,
        WaitingOnInput = runtime.WaitingOnInput,
        WaitingOnPlanConfirmation = runtime.WaitingOnPlanConfirmation,
        Busy = runtime.Busy,
        MaintenanceKind = runtime.MaintenanceKind,
        QueuePaused = runtime.QueuePaused,
        HasBackgroundWork = runtime.HasBackgroundWork,
        WaitingOnTerminal = runtime.WaitingOnTerminal
    };

    public static SessionRuntimeSnapshot WithBackgroundState(
        this SessionRuntimeSnapshot runtime,
        ISessionService sessions,
        string threadId)
    {
        runtime.HasBackgroundWork = sessions.HasBackgroundWork(threadId);
        runtime.WaitingOnTerminal = !runtime.QueuePaused && !runtime.WaitingOnPlanConfirmation
            && sessions.IsWaitingOnTerminal(threadId);
        return runtime;
    }

    /// <summary>
    /// Maps a turn into the wire DTO without item list.
    /// </summary>
    public static SessionWireTurn ToWire(this SessionTurn turn) =>
        turn.ToWire(includeItems: false);

    /// <summary>
    /// Maps a turn into the wire DTO, optionally including items.
    /// </summary>
    public static SessionWireTurn ToWire(this SessionTurn turn, bool includeItems) =>
        new()
        {
            Id = turn.Id,
            ThreadId = turn.ThreadId,
            Status = turn.Status,
            StartedAt = turn.StartedAt,
            CompletedAt = turn.CompletedAt,
            TokenUsage = turn.TokenUsage,
            Error = turn.Error,
            ProviderError = turn.ProviderError,
            HttpStatus = turn.HttpStatus,
            OriginChannel = turn.OriginChannel,
            Initiator = turn.Initiator,
            TurnTrigger = turn.Origin?.Trigger,
            ParentThreadId = turn.Origin?.ParentThreadId,
            ParentTurnId = turn.Origin?.ParentTurnId,
            RootThreadId = turn.Origin?.RootThreadId ?? turn.ThreadId,
            RootTurnId = turn.Origin?.RootTurnId ?? turn.Id,
            Items = includeItems ? turn.Items.Select(i => i.ToWire()).ToList() : null
        };

    /// <summary>
    /// Maps an item into the wire DTO.
    /// </summary>
    public static SessionWireItem ToWire(this SessionItem item) =>
        new()
        {
            Id = item.Id,
            TurnId = item.TurnId,
            Type = item.Type,
            Status = item.Status,
            CreatedAt = item.CreatedAt,
            CompletedAt = item.CompletedAt,
            InvocationOrigin = item.InvocationOrigin,
            InvocationSourceId = item.InvocationSourceId,
            PayloadKind = GetPayloadKind(item.Payload),
            Payload = item.Payload
        };

    /// <summary>
    /// Returns the JSON-RPC notification method name for a given <see cref="SessionEvent"/>.
    /// The AppServer must call this to determine the <c>"method"</c> field of each outbound notification.
    ///
    /// Key mapping for item delta events (all use <see cref="SessionEventType.ItemDelta"/> internally):
    /// <list type="bullet">
    /// <item><see cref="AgentMessageDelta"/> (<c>deltaKind = "agentMessage"</c>) → <c>"item/agentMessage/delta"</c></item>
    /// <item><see cref="ReasoningContentDelta"/> (<c>deltaKind = "reasoningContent"</c>) → <c>"item/reasoning/delta"</c></item>
    /// <item><see cref="CommandExecutionOutputDelta"/> (<c>deltaKind = "commandExecution"</c>) → <c>"item/commandExecution/outputDelta"</c></item>
    /// <item><see cref="CommandExecutionTerminalInteraction"/> → <c>"item/commandExecution/terminalInteraction"</c></item>
    /// <item><see cref="ToolCallArgumentsDelta"/> (<c>deltaKind = "toolCallArguments"</c>) → <c>"item/toolCall/argumentsDelta"</c></item>
    /// <item><see cref="ToolExecutionProgressPayload"/> → <c>"item/toolExecution/progress"</c></item>
    /// </list>
    /// All other mappings are 1:1 with the <see cref="SessionEventType"/> name converted to camelCase slash-notation.
    /// </summary>
    public static string ToWireMethodName(this SessionEvent evt) =>
        evt.EventType switch
        {
            SessionEventType.ThreadCreated => "thread/started",
            SessionEventType.ThreadResumed => "thread/resumed",
            SessionEventType.ThreadQueueUpdated => "thread/queue/updated",
            SessionEventType.TurnStarted => "turn/started",
            SessionEventType.TurnCompleted => "turn/completed",
            SessionEventType.TurnFailed => "turn/failed",
            SessionEventType.TurnCancelled => "turn/cancelled",
            SessionEventType.ItemStarted => "item/started",
            // ItemDelta maps to two different methods depending on payload DeltaKind
            SessionEventType.ItemDelta when evt.Payload is CommandExecutionOutputDelta => "item/commandExecution/outputDelta",
            SessionEventType.ItemDelta when evt.Payload is CommandExecutionTerminalInteraction => "item/commandExecution/terminalInteraction",
            SessionEventType.ItemDelta when evt.Payload is ReasoningContentDelta => "item/reasoning/delta",
            SessionEventType.ItemDelta when evt.Payload is ToolCallArgumentsDelta => "item/toolCall/argumentsDelta",
            SessionEventType.ItemDelta when evt.Payload is ToolExecutionProgressPayload => "item/toolExecution/progress",
            SessionEventType.ItemDelta => "item/agentMessage/delta",
            SessionEventType.ItemCompleted => "item/completed",
            SessionEventType.ApprovalRequested => "item/approval/request",
            SessionEventType.ApprovalResolved => "item/approval/resolved",
            SessionEventType.UserInputRequested => "item/tool/requestUserInput",
            SessionEventType.UserInputResolved => "item/tool/requestUserInput/resolved",
            SessionEventType.SubAgentProgress => "subagent/progress",
            SessionEventType.UsageDelta => "item/usage/delta",
            SessionEventType.TurnDiffUpdated => "turn/diff/updated",
            SessionEventType.SystemEvent => "system/event",
            _ => evt.EventType.ToString()
        };

    /// <summary>
    /// Maps an event into the wire DTO.
    /// </summary>
    public static SessionWireEvent ToWire(this SessionEvent evt) =>
        new()
        {
            EventId = evt.EventId,
            EventType = evt.EventType,
            ThreadId = evt.ThreadId,
            TurnId = evt.TurnId,
            ItemId = evt.ItemId,
            Timestamp = evt.Timestamp,
            PayloadKind = GetPayloadKind(evt.Payload),
            Payload = evt.Payload switch
            {
                SessionThread thread => thread.ToWire(),
                // Include items in turn notifications so clients receive the full turn state
                SessionTurn turn => turn.ToWire(includeItems: true),
                SessionItem item => item.ToWire(),
                // Map ThreadResumedPayload to wire shape: { thread, resumedBy }
                ThreadResumedPayload resumed => new
                {
                    thread = resumed.Thread.ToWire(),
                    resumedBy = resumed.ResumedBy
                },
                // Map TurnCancelledPayload to wire shape: { turn, reason }
                TurnCancelledPayload cancelled => new
                {
                    turn = cancelled.Turn.ToWire(includeItems: true),
                    reason = cancelled.Reason
                },
                // Map TurnFailedPayload to wire shape: { turn, error }
                TurnFailedPayload failed => new
                {
                    turn = failed.Turn.ToWire(includeItems: true),
                    error = failed.Error
                },
                // Map ThreadStatusChangedPayload to wire shape: { threadId, previousStatus, newStatus }
                ThreadStatusChangedPayload statusChanged => new
                {
                    threadId = evt.ThreadId,
                    previousStatus = statusChanged.PreviousStatus,
                    newStatus = statusChanged.NewStatus
                },
                ThreadQueueUpdatedPayload queueUpdated => new
                {
                    threadId = queueUpdated.ThreadId,
                    queuedInputs = queueUpdated.QueuedInputs
                },
                // Flatten text delta payloads per spec Section 6.3.
                AgentMessageDelta agentDelta => new { delta = agentDelta.TextDelta },
                ReasoningContentDelta reasoningDelta => new { delta = reasoningDelta.TextDelta },
                CommandExecutionOutputDelta commandDelta => new { delta = commandDelta.TextDelta },
                CommandExecutionTerminalInteraction interaction => new { sessionId = interaction.SessionId, stdin = interaction.Stdin },
                ToolCallArgumentsDelta toolCallDelta => new
                {
                    deltaKind = toolCallDelta.DeltaKind,
                    toolName = toolCallDelta.ToolName,
                    callId = toolCallDelta.CallId,
                    delta = toolCallDelta.Delta
                },
                ToolExecutionProgressPayload toolProgress => new
                {
                    callId = toolProgress.CallId,
                    toolName = toolProgress.ToolName,
                    progress = toolProgress.Progress
                },
                // SubAgent progress: pass through the payload as-is (entries array serialized directly)
                SubAgentProgressPayload => evt.Payload,
                // System event: pass through the payload as-is (kind + message)
                SystemEventPayload => evt.Payload,
                _ => evt.Payload
            }
        };

    /// <summary>
    /// Converts a wire input part into a <see cref="AIContent"/> for use with <see cref="ISessionService.SubmitInputAsync"/>.
    /// For <c>text</c> parts, returns <see cref="TextContent"/> directly.
    /// For <c>image</c> parts, decodes a valid base64 image data URL without network access and
    /// returns a safe text placeholder for unsupported persisted values. For <c>localImage</c>
    /// parts, returns a placeholder because local file reads require the shared input resolver.
    /// </summary>
    public static AIContent ToAIContent(this SessionInputPart part) =>
        part.Type switch
        {
            "text" => new TextContent(part.Text ?? string.Empty),
            "skillRef" => new TextContent(BuildSkillRefText(part)),
            "fileRef" => new TextContent(BuildFileRefText(part)),
            "mentionRef" => new TextContent(BuildMentionRefText(part)),
            "image" => SessionInputPartResolver.ResolvePersistedImage(part.Url),
            "localImage" when part.Path is { } path => new TextContent($"[localImage:{path}]"),
            _ => new TextContent(part.Text ?? string.Empty)
        };

    /// <summary>
    /// Builds the compatibility/display text used for user-message previews and
    /// fallback rendering from a sequence of native input parts.
    /// </summary>
    public static string BuildDisplayText(IEnumerable<SessionInputPart>? parts)
    {
        if (parts == null)
            return string.Empty;

        var sb = new StringBuilder();
        foreach (var part in parts)
        {
            sb.Append(part.Type switch
            {
                "text" => part.Text ?? string.Empty,
                "skillRef" => $"${part.Name?.TrimStart('/', '$') ?? string.Empty}",
                "fileRef" => $"@{(part.DisplayPath ?? part.Path ?? string.Empty)}",
                "mentionRef" => BuildMentionRefText(part),
                _ => string.Empty
            });
        }

        return sb.ToString();
    }

    /// <summary>
    /// Converts an <see cref="AIContent"/> into a wire input part for serialization.
    /// <see cref="DataContent"/> instances carry base64 <c>data:</c> URIs and are mapped to
    /// the <c>"image"</c> wire type with the data URI as the URL field.
    /// </summary>
    public static SessionInputPart ToWireInputPart(this AIContent content) =>
        content switch
        {
            TextContent tc => new SessionInputPart { Type = "text", Text = tc.Text },
            DataContent dc => new SessionInputPart { Type = "image", Url = dc.Uri },
            _ => new SessionInputPart { Type = "text", Text = content.ToString() }
        };

    private static string? GetPayloadKind(object? payload) =>
        payload switch
        {
            AgentMessageDelta => "agentMessageDelta",
            ReasoningContentDelta => "reasoningContentDelta",
            CommandExecutionOutputDelta => "commandExecutionOutputDelta",
            CommandExecutionTerminalInteraction => "commandExecutionTerminalInteraction",
            ToolCallArgumentsDelta => "toolCallArgumentsDelta",
            ToolExecutionProgressPayload => "toolExecutionProgress",
            CommandExecutionPayload => "commandExecution",
            ToolExecutionPayload => "toolExecution",
            ImageGenerationPayload => "imageGeneration",
            WebSearchPayload => "webSearch",
            ApprovalRequestPayload => "approvalRequest",
            ApprovalResponsePayload => "approvalResponse",
            UserInputRequestPayload => "userInputRequest",
            UserInputResponsePayload => "userInputResponse",
            ErrorPayload => "error",
            ToolCallPayload => "toolCall",
            McpToolCallPayload => "mcpToolCall",
            DynamicToolCallPayload => "dynamicToolCall",
            ToolResultPayload => "toolResult",
            UserMessagePayload => "userMessage",
            AgentMessagePayload => "agentMessage",
            ReasoningContentPayload => "reasoningContent",
            SystemNoticePayload => "systemNotice",
            SessionThread => "thread",
            SessionTurn => "turn",
            SessionItem => "item",
            ThreadStatusChangedPayload => "threadStatusChanged",
            ThreadResumedPayload => "threadResumed",
            ThreadQueueUpdatedPayload => "threadQueueUpdated",
            TurnCancelledPayload => "turnCancelled",
            TurnFailedPayload => "turnFailed",
            SubAgentProgressPayload => "subAgentProgress",
            TurnDiffUpdatedPayload => "turnDiffUpdated",
            SystemEventPayload => "systemEvent",
            _ => null
        };

    private static string BuildSkillRefText(SessionInputPart part)
    {
        var name = part.Name?.Trim().TrimStart('/') ?? string.Empty;
        return string.IsNullOrWhiteSpace(name) ? string.Empty : $"${name}";
    }

    private static string BuildMentionRefText(SessionInputPart part) => $"@{part.Name}";

    public static string BuildFileRefText(SessionInputPart part)
    {
        var path = (part.Path ?? part.DisplayPath ?? string.Empty).Trim();
        return string.IsNullOrWhiteSpace(path) ? string.Empty : $"@{path}";
    }
}
