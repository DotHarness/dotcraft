using System.Text.Json;

namespace DotCraft.Plugins;

public enum PluginManifestFormat
{
    DotCraft,
    AgentPlugins,
    Folder
}

public sealed record PluginManifestLocation(string Path, PluginManifestFormat Format)
{
    public const string AgentPluginsSchemaPrefix = "https://agent-plugins.org/schemas/";

    private static readonly string[] ManifestFolders = [".codex-plugin", ".claude-plugin", ".cursor-plugin"];

    public static PluginManifestLocation? Find(string pluginRoot)
    {
        var craft = System.IO.Path.Combine(pluginRoot, ".craft-plugin", "plugin.json");
        if (File.Exists(craft))
            return new PluginManifestLocation(craft, PluginManifestFormat.DotCraft);

        var root = System.IO.Path.Combine(pluginRoot, "plugin.json");
        if (File.Exists(root) && NamesAgentPluginsSchema(root))
            return new PluginManifestLocation(root, PluginManifestFormat.AgentPlugins);

        foreach (var folder in ManifestFolders)
        {
            var path = System.IO.Path.Combine(pluginRoot, folder, "plugin.json");
            if (File.Exists(path))
                return new PluginManifestLocation(path, PluginManifestFormat.Folder);
        }

        return null;
    }

    private static bool NamesAgentPluginsSchema(string path)
    {
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(path), new JsonDocumentOptions
            {
                AllowTrailingCommas = true,
                CommentHandling = JsonCommentHandling.Skip
            });
            return document.RootElement.ValueKind == JsonValueKind.Object
                   && document.RootElement.TryGetProperty("$schema", out var schema)
                   && schema.ValueKind == JsonValueKind.String
                   && schema.GetString()!.StartsWith(AgentPluginsSchemaPrefix, StringComparison.Ordinal);
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}
