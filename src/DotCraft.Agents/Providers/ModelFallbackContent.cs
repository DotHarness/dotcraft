using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

public sealed class ModelFallbackContent(string fromModel, string toModel, JsonElement trigger) : AIContent
{
    public string FromModel { get; } = fromModel;
    public string ToModel { get; } = toModel;
    public JsonElement Trigger { get; } = trigger;
}
