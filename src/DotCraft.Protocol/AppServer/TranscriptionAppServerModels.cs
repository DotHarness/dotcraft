using System.Text.Json.Serialization;

namespace DotCraft.Protocol.AppServer;

public sealed class TranscriptionCreateParams : ExtensibleJsonObject
{
    [JsonPropertyName("providerId")] public required string ProviderId { get; init; }

    [JsonPropertyName("accountId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> AccountId { get; init; }

    [JsonPropertyName("language")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Language { get; init; }

    [JsonPropertyName("data")] public required string Data { get; init; }

    [JsonPropertyName("mimeType")] public required string MimeType { get; init; }
}

public sealed class TranscriptionResult : ExtensibleJsonObject
{
    [JsonPropertyName("text")] public required string Text { get; init; }
}

public sealed class TranscriptionStreamStartParams : ExtensibleJsonObject
{
    [JsonPropertyName("providerId")] public required string ProviderId { get; init; }

    [JsonPropertyName("accountId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> AccountId { get; init; }

    [JsonPropertyName("language")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Language { get; init; }

    [JsonPropertyName("sampleRate")] public required int SampleRate { get; init; }
}

public sealed class TranscriptionStreamStartResult : ExtensibleJsonObject
{
    [JsonPropertyName("streamId")] public required string StreamId { get; init; }
}

public sealed class TranscriptionStreamAppendNotification : ExtensibleJsonObject
{
    [JsonPropertyName("streamId")] public required string StreamId { get; init; }

    [JsonPropertyName("data")] public required string Data { get; init; }
}

public sealed class TranscriptionStreamParams : ExtensibleJsonObject
{
    [JsonPropertyName("streamId")] public required string StreamId { get; init; }
}

public sealed class TranscriptionStreamUpdatedNotification : ExtensibleJsonObject
{
    [JsonPropertyName("streamId")] public required string StreamId { get; init; }

    [JsonPropertyName("text")] public required string Text { get; init; }
}

public sealed class TranscriptionStreamStopRequestedNotification : ExtensibleJsonObject
{
    [JsonPropertyName("streamId")] public required string StreamId { get; init; }
}
