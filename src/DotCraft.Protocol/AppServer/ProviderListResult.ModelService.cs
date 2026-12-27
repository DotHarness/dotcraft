using System.Text.Json.Serialization;

namespace DotCraft.Protocol.AppServer;

public sealed partial class ProviderListResult
{
    [JsonPropertyName("modelService")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<ModelServiceInfo> ModelService { get; init; }
}

public sealed class ModelServiceInfo : ExtensibleJsonObject
{
    [JsonPropertyName("id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Id { get; init; }

    [JsonPropertyName("displayName")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> DisplayName { get; init; }

    [JsonPropertyName("endpoint")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Endpoint { get; init; }

    /// <summary>One of <c>connected</c>, <c>unavailable</c>, or <c>unauthorized</c>.</summary>
    [JsonPropertyName("status")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Status { get; init; }
}
