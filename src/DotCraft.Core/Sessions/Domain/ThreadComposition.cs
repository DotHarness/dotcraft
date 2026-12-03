using System.Text.Json.Serialization;

namespace DotCraft.Sessions;

public sealed record ThreadComposition
{
    private IReadOnlyList<string> _toolSources = [];

    public string? SystemPrompt { get; init; }

    [JsonInclude]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    internal string? AppendSystemPrompt { get; init; }

    [JsonInclude]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    internal bool InheritPrompt { get; init; }

    [JsonInclude]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    internal bool InheritTools { get; init; }

    [JsonInclude]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    internal IReadOnlyList<BuiltInToolBinding>? BuiltInTools { get; init; }

    [JsonIgnore]
    internal IReadOnlyList<string>? RequestedToolNames { get; init; }

    /// <summary>A null system prompt or tool list inherits the corresponding default. An empty value replaces it with nothing.</summary>
    public static ThreadComposition ForClientOverrides(
        string? systemPrompt,
        string? appendSystemPrompt,
        IReadOnlyList<string>? tools)
    {
        if (systemPrompt is null && appendSystemPrompt is null && tools is null)
            throw new ArgumentException("At least one Thread composition override is required.");

        return new ThreadComposition
        {
            InheritPrompt = systemPrompt is null,
            InheritTools = tools is null,
            SystemPrompt = systemPrompt,
            AppendSystemPrompt = appendSystemPrompt,
            RequestedToolNames = tools is null ? null : Array.AsReadOnly(tools.ToArray()),
        };
    }

    public IReadOnlyList<string> ToolSources
    {
        get => _toolSources;
        init
        {
            ArgumentNullException.ThrowIfNull(value);
            _toolSources = Array.AsReadOnly(value.ToArray());
        }
    }

    internal sealed record BuiltInToolBinding(string Name, string SourceId, string SourceToolId);
}
