using System.Text.Json;
using System.Text.Json.Serialization;

namespace DotCraft.Protocol.AppServer;

public sealed class ThreadAttachmentListParams : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")]
    public required string ThreadId { get; init; }

    [JsonPropertyName("cursor")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Cursor { get; init; }

    [JsonPropertyName("limit")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public uint? Limit { get; init; }
}

public sealed class ThreadAttachment : ExtensibleJsonObject
{
    [JsonPropertyName("id")]
    public required string Id { get; init; }

    [JsonPropertyName("attachmentType")]
    public required string AttachmentType { get; init; }

    [JsonPropertyName("identityKey")]
    public required string IdentityKey { get; init; }

    [JsonPropertyName("payload")]
    public required JsonElement Payload { get; init; }

    [JsonPropertyName("createdAt")]
    [JsonSafeInteger]
    public required long CreatedAt { get; init; }
}

public sealed class ThreadAttachmentListResult : ExtensibleJsonObject
{
    [JsonPropertyName("data")]
    public required IReadOnlyList<ThreadAttachment> Data { get; init; }

    [JsonPropertyName("nextCursor")]
    [JsonRequired]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? NextCursor { get; init; }
}
