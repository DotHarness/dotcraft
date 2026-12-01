using DotCraft.Skills;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;

namespace DotCraft.AppServer;

/// <summary>
/// Normalizes transport-native input parts and materializes tag references into
/// the model-visible prompt snapshot used for a turn.
/// </summary>
internal sealed class InputMaterializationService(
    SkillsLoader? skillsLoader)
{
    private const string PluginMentionPrefix = "plugin://";

    public SessionInputMaterializationResult Materialize(IReadOnlyList<SessionInputPart> input)
    {
        var nativeParts = NormalizeInputParts(input);
        return MaterializeNormalized(nativeParts);
    }

    public SessionInputMaterializationResult MaterializeNormalized(IReadOnlyList<SessionInputPart> input)
    {
        var nativeParts = input.ToList();
        var materializedParts = new List<SessionInputPart>();

        foreach (var part in nativeParts)
        {
            materializedParts.AddRange(MaterializePart(part));
        }

        return new SessionInputMaterializationResult
        {
            NativeInputParts = nativeParts,
            MaterializedInputParts = materializedParts,
            DisplayText = SessionWireMapper.BuildDisplayText(nativeParts)
        };
    }

    internal static List<SessionInputPart> NormalizeInputParts(IReadOnlyList<SessionInputPart> input)
    {
        var normalized = new List<SessionInputPart>(input.Count);
        foreach (var part in input)
        {
            switch (part.Type)
            {
                case "contextRef":
                    normalized.Add(part with { Context = SessionContextMaterializer.Validate(part.Context) });
                    break;
                case "text":
                    if (!string.IsNullOrEmpty(part.Text))
                        normalized.Add(part with { Text = part.Text });
                    break;
                case "skillRef":
                {
                    var name = NormalizeSkillName(part.Name);
                    if (!string.IsNullOrWhiteSpace(name))
                        normalized.Add(part with { Name = name });
                    break;
                }
                case "mentionRef":
                {
                    var name = part.Name?.Trim();
                    var path = part.Path?.Trim();
                    if (!string.IsNullOrEmpty(name)
                        && path?.StartsWith(PluginMentionPrefix, StringComparison.Ordinal) == true)
                    {
                        normalized.Add(part with { Name = name, Path = path });
                    }
                    break;
                }
                case "fileRef":
                {
                    var path = string.IsNullOrWhiteSpace(part.Path) ? null : part.Path.Trim();
                    var displayPath = string.IsNullOrWhiteSpace(part.DisplayPath) ? path : part.DisplayPath.Trim();
                    if (!string.IsNullOrWhiteSpace(path))
                    {
                        normalized.Add(part with
                        {
                            Path = path,
                            DisplayPath = displayPath
                        });
                    }
                    break;
                }
                case "image":
                    if (!string.IsNullOrWhiteSpace(part.Url))
                        normalized.Add(part with { Url = part.Url.Trim() });
                    break;
                case "localImage":
                    if (!string.IsNullOrWhiteSpace(part.Path))
                    {
                        normalized.Add(part with
                        {
                            Path = part.Path.Trim(),
                            MimeType = string.IsNullOrWhiteSpace(part.MimeType) ? null : part.MimeType.Trim(),
                            FileName = string.IsNullOrWhiteSpace(part.FileName) ? null : part.FileName.Trim()
                        });
                    }
                    break;
            }
        }

        return normalized;
    }

    private IEnumerable<SessionInputPart> MaterializePart(SessionInputPart part)
    {
        switch (part.Type)
        {
            case "contextRef":
                foreach (var expanded in SessionContextMaterializer.Materialize(part.Context!))
                    yield return expanded;
                yield break;
            case "skillRef":
            {
                var name = NormalizeSkillName(part.Name);
                var loaded = !string.IsNullOrWhiteSpace(name)
                    ? skillsLoader?.LoadSkillBody(name)
                    : null;
                yield return new SessionInputPart
                {
                    Type = "text",
                    Text = loaded == null
                        ? SessionWireMapper.BuildDisplayText([part])
                        : FormatSkillContext(loaded.Name, loaded.Path)
                };
                yield break;
            }
            case "fileRef":
                yield return new SessionInputPart
                {
                    Type = "text",
                    Text = SessionWireMapper.BuildFileRefText(part)
                };
                yield break;
            case "mentionRef":
                yield return new SessionInputPart
                {
                    Type = "text",
                    Text = FormatPluginMention(part.Name!, part.Path!)
                };
                yield break;
            default:
                yield return part;
                yield break;
        }
    }

    private string FormatPluginMention(string name, string path)
    {
        var pluginKey = path[PluginMentionPrefix.Length..].Split('?', 2)[0];
        var skills = skillsLoader?.ListPluginSkills(pluginKey) ?? [];
        var lines = new List<string> { $"The user selected the `{name}` plugin ({path})." };
        lines.AddRange(skills.Select(skill => FormatSkillContext(skill.Name, skill.Path)));
        return string.Join("\n", lines);
    }

    private static string? NormalizeSkillName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
            return null;
        return name.Trim().TrimStart('/', '$');
    }

    private static string FormatSkillContext(string name, string path)
    {
        return $"""
                <skill>
                <name>{EscapeXml(name)}</name>
                <path>{EscapeXml(path)}</path>
                </skill>
                """;
    }

    private static string EscapeXml(string text)
    {
        return text
            .Replace("&", "&amp;")
            .Replace("<", "&lt;")
            .Replace(">", "&gt;")
            .Replace("\"", "&quot;");
    }
}

internal sealed record SessionInputMaterializationResult
{
    public IReadOnlyList<SessionInputPart> NativeInputParts { get; init; } = [];

    public IReadOnlyList<SessionInputPart> MaterializedInputParts { get; init; } = [];

    public string DisplayText { get; init; } = string.Empty;
}
