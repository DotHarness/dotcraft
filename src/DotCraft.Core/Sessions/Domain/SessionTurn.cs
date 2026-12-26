using System.Text.Json.Serialization;

namespace DotCraft.Sessions;

/// <summary>
/// A Turn is one unit of agent work initiated by user input.
/// A Turn starts when the user submits a message and ends when the agent
/// finishes responding (or fails, or is cancelled).
/// </summary>
public sealed class SessionTurn
{
    /// <summary>
    /// Unique within the Thread. Format: turn_{3-digit-sequence} (e.g., turn_001).
    /// </summary>
    public string Id { get; set; } = string.Empty;

    /// <summary>
    /// Reference to the parent Thread.
    /// </summary>
    public string ThreadId { get; set; } = string.Empty;

    public TurnStatus Status { get; set; }

    /// <summary>
    /// The user's input Item that initiated this Turn. Always of type UserMessage.
    /// </summary>
    public SessionItem? Input { get; set; }

    /// <summary>
    /// All Items produced during this Turn, including the Input. Append-only.
    /// </summary>
    public List<SessionItem> Items { get; set; } = [];

    internal Lock ItemsLock { get; } = new();

    internal void AddItem(SessionItem item)
    {
        lock (ItemsLock)
            Items.Add(item);
    }

    internal int RemovalVersion { get; private set; }

    internal void RemoveItem(SessionItem item)
    {
        lock (ItemsLock)
        {
            if (Items.Remove(item))
                RemovalVersion++;
        }
    }

    internal List<SessionItem> SnapshotItems()
    {
        lock (ItemsLock)
            return Items.ConvertAll(static item => item.Snapshot());
    }

    internal SessionTurn Snapshot() => new()
    {
        Id = Id,
        ThreadId = ThreadId,
        Status = Status,
        Input = Input,
        Items = SnapshotItems(),
        StartedAt = StartedAt,
        CompletedAt = CompletedAt,
        TokenUsage = TokenUsage,
        Error = Error,
        ProviderError = ProviderError,
        HttpStatus = HttpStatus,
        OriginChannel = OriginChannel,
        Initiator = Initiator,
        Origin = Origin,
        SampledModel = SampledModel
    };

    public DateTimeOffset StartedAt { get; set; }

    /// <summary>
    /// Set when Status transitions to a terminal state (Completed, Failed, Cancelled).
    /// </summary>
    public DateTimeOffset? CompletedAt { get; set; }

    /// <summary>
    /// Accumulated token counts for this Turn.
    /// </summary>
    public TokenUsageInfo? TokenUsage { get; set; }

    /// <summary>
    /// Human-readable error description when Status is Failed.
    /// </summary>
    public string? Error { get; set; }

    /// <summary>
    /// Stable provider failure classification when Status is Failed and the provider reported one.
    /// </summary>
    public string? ProviderError { get; set; }

    /// <summary>
    /// Upstream HTTP status when Status is Failed and the failure came from the wire.
    /// </summary>
    public int? HttpStatus { get; set; }

    /// <summary>
    /// Channel that originated this Turn (recorded for cross-channel resume attribution).
    /// </summary>
    public string? OriginChannel { get; set; }

    /// <summary>
    /// Durable metadata describing who initiated this turn.
    /// </summary>
    public TurnInitiatorContext? Initiator { get; set; }

    /// <summary>Trigger and lineage fixed when the Turn starts from input, null for Turns that did not, such as imported ones.</summary>
    public TurnOrigin? Origin { get; set; }

    [JsonInclude]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    internal SampledTurnModel? SampledModel { get; set; }
}

internal sealed record SampledTurnModel(ContextHandoffEndpoint Identity, int AfterItemSequence);
