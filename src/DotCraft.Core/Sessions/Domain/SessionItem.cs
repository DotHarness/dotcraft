using System.Text.Json.Serialization;

namespace DotCraft.Sessions;

/// <summary>
/// An Item is the atomic unit of input/output within a Turn.
/// Every piece of information exchanged between the user, agent, and tools
/// is represented as an Item with a typed payload and an explicit lifecycle.
/// </summary>
public sealed class SessionItem
{
    /// <summary>
    /// Unique within the Turn. Format: item_{3-digit-sequence} (e.g., item_001).
    /// </summary>
    public string Id { get; set { field = value; MarkChanged(); } } = string.Empty;

    /// <summary>
    /// Reference to the parent Turn.
    /// </summary>
    public string TurnId { get; set { field = value; MarkChanged(); } } = string.Empty;

    public ItemType Type { get; set { field = value; MarkChanged(); } }

    public ItemStatus Status { get; set { field = value; MarkChanged(); } }

    /// <summary>
    /// Type-specific payload. The concrete type corresponds to the ItemType value.
    /// Use the typed accessor methods to retrieve the payload with the correct type.
    /// </summary>
    public object? Payload { get; set { field = value; MarkChanged(); } }

    public DateTimeOffset CreatedAt { get; set { field = value; MarkChanged(); } }

    public DateTimeOffset? CompletedAt { get; set { field = value; MarkChanged(); } }

    public string? InvocationOrigin { get; set { field = value; MarkChanged(); } }

    public string? InvocationSourceId { get; set { field = value; MarkChanged(); } }

    public bool FreeformCall { get; set { field = value; MarkChanged(); } }

    private PersistedTurnItems.Changes? _changes;
    private int _position;

    internal void Track(PersistedTurnItems.Changes changes, int position)
    {
        _position = position;
        _changes = changes;
    }

    private void MarkChanged() => _changes?.Mark(_position);

    internal SessionItem Snapshot() => new()
    {
        Id = Id,
        TurnId = TurnId,
        Type = Type,
        Status = Status,
        CreatedAt = CreatedAt,
        CompletedAt = CompletedAt,
        InvocationOrigin = InvocationOrigin,
        InvocationSourceId = InvocationSourceId,
        FreeformCall = FreeformCall,
        Payload = Payload
    };

    // Typed payload accessors

    [JsonIgnore]
    public UserMessagePayload? AsUserMessage =>
        Payload as UserMessagePayload;

    [JsonIgnore]
    public AgentMessagePayload? AsAgentMessage =>
        Payload as AgentMessagePayload;

    [JsonIgnore]
    public ReasoningContentPayload? AsReasoningContent =>
        Payload as ReasoningContentPayload;

    [JsonIgnore]
    public CommandExecutionPayload? AsCommandExecution =>
        Payload as CommandExecutionPayload;

    [JsonIgnore]
    public ToolExecutionPayload? AsToolExecution =>
        Payload as ToolExecutionPayload;

    [JsonIgnore]
    public ImageGenerationPayload? AsImageGeneration =>
        Payload as ImageGenerationPayload;

    [JsonIgnore]
    public WebSearchPayload? AsWebSearch =>
        Payload as WebSearchPayload;

    [JsonIgnore]
    public ToolCallPayload? AsToolCall =>
        Payload as ToolCallPayload;

    [JsonIgnore]
    public McpToolCallPayload? AsMcpToolCall =>
        Payload as McpToolCallPayload;

    [JsonIgnore]
    public DynamicToolCallPayload? AsDynamicToolCall =>
        Payload as DynamicToolCallPayload;

    [JsonIgnore]
    public bool IsToolInvocation =>
        Payload is ToolCallPayload or McpToolCallPayload or DynamicToolCallPayload;

    [JsonIgnore]
    public ToolResultPayload? AsToolResult =>
        Payload as ToolResultPayload;

    [JsonIgnore]
    public ApprovalRequestPayload? AsApprovalRequest =>
        Payload as ApprovalRequestPayload;

    [JsonIgnore]
    public ApprovalResponsePayload? AsApprovalResponse =>
        Payload as ApprovalResponsePayload;

    [JsonIgnore]
    public UserInputRequestPayload? AsUserInputRequest =>
        Payload as UserInputRequestPayload;

    [JsonIgnore]
    public UserInputResponsePayload? AsUserInputResponse =>
        Payload as UserInputResponsePayload;

    [JsonIgnore]
    public ErrorPayload? AsError =>
        Payload as ErrorPayload;

    [JsonIgnore]
    public SystemNoticePayload? AsSystemNotice =>
        Payload as SystemNoticePayload;
}
