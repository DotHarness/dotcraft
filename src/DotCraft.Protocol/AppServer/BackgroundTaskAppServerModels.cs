using System.Text.Json.Serialization;

namespace DotCraft.Protocol.AppServer;

public sealed class BackgroundTaskSummary : ExtensibleJsonObject
{
    [JsonPropertyName("taskId")]
    public required string TaskId { get; init; }

    [JsonPropertyName("kind")]
    public required string Kind { get; init; }

    [JsonPropertyName("displayName")]
    public required string DisplayName { get; init; }

    [JsonPropertyName("ownerThreadId")]
    public required string OwnerThreadId { get; init; }

    [JsonPropertyName("label")]
    public required string Label { get; init; }

    [JsonPropertyName("status")]
    public required string Status { get; init; }

    [JsonPropertyName("kindStatus")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? KindStatus { get; init; }

    [JsonPropertyName("turnId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TurnId { get; init; }

    [JsonPropertyName("callId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CallId { get; init; }

    [JsonPropertyName("startedAt")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? StartedAt { get; init; }
}

public sealed class BackgroundTaskListParams : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")]
    public required string ThreadId { get; init; }

    [JsonPropertyName("runningOnly")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? RunningOnly { get; init; }
}

public sealed class BackgroundTaskListResult : ExtensibleJsonObject
{
    [JsonPropertyName("tasks")]
    public required IReadOnlyList<BackgroundTaskSummary> Tasks { get; init; }
}

public sealed class BackgroundTaskStopParams : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")]
    public required string ThreadId { get; init; }

    [JsonPropertyName("taskId")]
    public required string TaskId { get; init; }
}

public sealed class BackgroundTaskStopResult : ExtensibleJsonObject
{
    [JsonPropertyName("task")]
    public required BackgroundTaskSummary Task { get; init; }
}

public sealed class BackgroundTaskChangedNotification : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")]
    public required string ThreadId { get; init; }
}
