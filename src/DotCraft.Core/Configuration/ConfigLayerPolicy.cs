using System.Text.Json.Nodes;

namespace DotCraft.Configuration;

internal sealed class ConfigLayerPolicy(IReadOnlyList<string> userLayerOnlySections)
{
    private readonly string[][] _sections = userLayerOnlySections.Select(ConfigJsonPath.Split).ToArray();

    public JsonObject FilterWorkspace(JsonObject workspace)
    {
        if (_sections.Length == 0)
            return workspace;
        var filtered = (JsonObject)workspace.DeepClone();
        foreach (var section in _sections)
            RemoveSection(filtered, section, 0);
        return filtered;
    }

    public string? FindUserOnlySection(string[] path) =>
        _sections.FirstOrDefault(section => path.Length >= section.Length
            && section.SequenceEqual(path.Take(section.Length), StringComparer.OrdinalIgnoreCase))
            is { } match ? ConfigJsonPath.Join(match) : null;

    public string? FindChangedUserOnlySection(JsonObject previous, JsonObject next)
    {
        foreach (var section in _sections)
        {
            if (!JsonNode.DeepEquals(SectionSnapshot(previous, section, 0), SectionSnapshot(next, section, 0)))
                return ConfigJsonPath.Join(section);
        }

        return null;
    }

    private static void RemoveSection(JsonObject obj, string[] path, int depth)
    {
        foreach (var key in MatchingKeys(obj, path[depth]).ToArray())
        {
            if (depth == path.Length - 1)
                obj.Remove(key);
            else if (obj[key] is JsonObject { Count: > 0 } child)
            {
                RemoveSection(child, path, depth + 1);
                if (child.Count == 0)
                    obj.Remove(key);
            }
        }
    }

    private static JsonObject SectionSnapshot(JsonObject obj, string[] path, int depth)
    {
        var snapshot = new JsonObject();
        foreach (var key in MatchingKeys(obj, path[depth]))
        {
            if (depth == path.Length - 1)
                snapshot.Add(key, obj[key]?.DeepClone());
            else if (obj[key] is JsonObject child && SectionSnapshot(child, path, depth + 1) is { Count: > 0 } nested)
                snapshot.Add(key, nested);
        }

        return snapshot;
    }

    private static IEnumerable<string> MatchingKeys(JsonObject obj, string name) =>
        obj.Select(pair => pair.Key).Where(key => string.Equals(key, name, StringComparison.OrdinalIgnoreCase));
}
