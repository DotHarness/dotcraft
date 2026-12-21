using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Plugins;

public static partial class PluginManifestParser
{
    public const string AgentPluginsManifestSchema = PluginManifestLocation.AgentPluginsSchemaPrefix + "1.0.0/plugin.schema.json";

    private const string ExtensionNamespace = "com.openai";

    private static readonly string[] UnsupportedContributionFields =
        ["apps", "agents", "commands", "rules", "outputStyles", "lspServers"];

    internal static readonly JsonDocumentOptions DocumentOptions = new()
    {
        AllowTrailingCommas = true,
        CommentHandling = JsonCommentHandling.Skip,
        AllowDuplicateProperties = false
    };

    private static PluginManifestParseResult LoadForeign(string pluginRoot, PluginManifestLocation location)
    {
        var manifestPath = location.Path;
        var diagnostics = new List<PluginDiagnostic>();
        JsonObject root;
        try
        {
            if (JsonNode.Parse(File.ReadAllText(manifestPath), documentOptions: DocumentOptions) is not JsonObject parsed)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginManifest",
                    "Plugin manifest must be a JSON object.",
                    path: manifestPath));
                return new PluginManifestParseResult(null, diagnostics);
            }

            root = parsed;
        }
        catch (JsonException ex)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginManifestJson",
                $"Failed to parse plugin manifest JSON: {ex.Message}",
                path: manifestPath));
            return new PluginManifestParseResult(null, diagnostics);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "PluginManifestReadFailed",
                $"Failed to read plugin manifest: {ex.Message}",
                path: manifestPath));
            return new PluginManifestParseResult(null, diagnostics);
        }

        return ParseForeign(pluginRoot, root, location.Format, manifestPath, metadataOnly: false);
    }

    internal static PluginManifestParseResult LoadEntryManifest(string pluginRoot, JsonObject fields, string manifestPath) =>
        ParseForeign(pluginRoot, fields, PluginManifestFormat.Folder, manifestPath, metadataOnly: false);

    internal static PluginManifestParseResult ReadEntryMetadata(string rootPath, JsonObject fields, string manifestPath) =>
        ParseForeign(rootPath, fields, PluginManifestFormat.Folder, manifestPath, metadataOnly: true);

    private static PluginManifestParseResult ParseForeign(
        string pluginRoot,
        JsonObject root,
        PluginManifestFormat format,
        string manifestPath,
        bool metadataOnly)
    {
        var diagnostics = new List<PluginDiagnostic>();
        var agentPlugins = format == PluginManifestFormat.AgentPlugins;
        var name = ReadString(root, "name");
        var id = string.IsNullOrWhiteSpace(name) && !agentPlugins
            ? Path.GetFileName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(pluginRoot)))
            : name?.Trim();

        if (agentPlugins && ReadString(root, "$schema") is var schema && schema != AgentPluginsManifestSchema)
            diagnostics.Add(PluginDiagnostic.Error(
                "UnsupportedPluginManifestVersion",
                $"Unsupported Agent Plugins schema '{schema}'. The supported schema is '{AgentPluginsManifestSchema}'.",
                id,
                path: manifestPath));

        if (!IsValidPluginId(id))
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginId",
                "Plugin name must be a valid plugin id: ASCII letters, digits, '.', '_', '-', or ':'.",
                id,
                path: manifestPath));

        if (root["version"] is not null && ReadString(root, "version") == null)
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginVersion",
                "Plugin version must be a string when declared.",
                id,
                path: manifestPath));

        var extension = agentPlugins ? (root["extensions"] as JsonObject)?[ExtensionNamespace] as JsonObject : null;
        var contributions = agentPlugins ? extension ?? new JsonObject() : root;

        var interfaceMetadata = ParseForeignInterface(pluginRoot, contributions["interface"], id, manifestPath, diagnostics);
        if (metadataOnly)
        {
            if (diagnostics.Any(d => d.Severity == PluginDiagnosticSeverity.Error))
                return new PluginManifestParseResult(null, diagnostics);

            return new PluginManifestParseResult(
                BuildForeignManifest(id!, root, interfaceMetadata is null ? null : interfaceMetadata with { ComposerIcon = null, Logo = null },
                    format, pluginRoot, manifestPath),
                diagnostics);
        }

        var skillsPaths = agentPlugins
            ? DefaultSkillsPaths(pluginRoot)
            : ResolveForeignSkillsPaths(pluginRoot, root["skills"], id, manifestPath, diagnostics);
        var mcpServersPath = (string?)null;
        var inlineMcpServers = (JsonObject?)null;
        if (agentPlugins)
        {
            var agentMcp = Path.Combine(pluginRoot, "mcp.json");
            mcpServersPath = File.Exists(agentMcp) ? Path.GetFullPath(agentMcp) : null;
        }
        else if (root["mcpServers"] is JsonObject inline)
        {
            inlineMcpServers = (JsonObject)inline.DeepClone();
        }
        else
        {
            var declared = root["mcpServers"];
            if (declared is not null and not JsonValue)
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginManifestPath",
                    "Manifest field 'mcpServers' must be a path or a server map.",
                    id,
                    path: manifestPath));
            mcpServersPath = ResolveOptionalMcpServersPath(
                pluginRoot, ReadString(root, "mcpServers"), id, manifestPath, diagnostics);
        }

        var hooks = ParseManifestHooks(pluginRoot, contributions["hooks"], id, manifestPath, diagnostics);
        var settings = agentPlugins
            ? null
            : ParseForeignUserConfig(root["userConfig"], id, manifestPath, diagnostics);
        AddUnsupportedContributionDiagnostics(root, id, manifestPath, diagnostics);
        if (extension != null)
            AddUnsupportedContributionDiagnostics(extension, id, manifestPath, diagnostics);

        if (!skillsPaths.Any(Directory.Exists)
            && !(mcpServersPath != null && File.Exists(mcpServersPath))
            && inlineMcpServers is not { Count: > 0 }
            && hooks?.HasAny != true)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "MissingPluginCapabilities",
                "Plugin declares no skills, MCP servers, or hooks that DotCraft loads.",
                id,
                path: manifestPath));
        }

        if (diagnostics.Any(d => d.Severity == PluginDiagnosticSeverity.Error))
            return new PluginManifestParseResult(null, diagnostics);

        var manifest = BuildForeignManifest(id!, root, interfaceMetadata, format, pluginRoot, manifestPath) with
        {
            SkillsPaths = skillsPaths,
            McpServersPath = mcpServersPath,
            InlineMcpServers = inlineMcpServers,
            Hooks = hooks,
            Settings = settings
        };
        return new PluginManifestParseResult(manifest, diagnostics);
    }

    private static PluginManifest BuildForeignManifest(
        string id,
        JsonObject root,
        PluginInterfaceMetadata? interfaceMetadata,
        PluginManifestFormat format,
        string pluginRoot,
        string manifestPath) =>
        new()
        {
            SchemaVersion = 0,
            Id = id,
            Version = NormalizeOptional(ReadString(root, "version")),
            DisplayName = interfaceMetadata?.DisplayName ?? id,
            Description = NormalizeOptional(ReadString(root, "description")),
            Interface = interfaceMetadata,
            Format = format,
            RootPath = Path.GetFullPath(pluginRoot),
            ManifestPath = Path.GetFullPath(manifestPath)
        };

    private static IReadOnlyList<string> DefaultSkillsPaths(string pluginRoot)
    {
        var path = Path.Combine(pluginRoot, "skills");
        return Directory.Exists(path) ? [Path.GetFullPath(path)] : [];
    }

    private static IReadOnlyList<string> ResolveForeignSkillsPaths(
        string pluginRoot,
        JsonNode? node,
        string? pluginId,
        string manifestPath,
        List<PluginDiagnostic> diagnostics)
    {
        if (node == null)
            return DefaultSkillsPaths(pluginRoot);

        JsonNode?[] declared = node is JsonArray array ? [.. array] : [node];
        var paths = new List<string>();
        foreach (var item in declared)
        {
            if (item is not JsonValue value || !value.TryGetValue<string>(out var text))
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginManifestPath",
                    "Manifest field 'skills' must be a path or a list of paths.",
                    pluginId,
                    path: manifestPath));
                continue;
            }

            var resolved = ResolveOptionalManifestPath(pluginRoot, text, "skills", pluginId, manifestPath, diagnostics);
            if (resolved != null && !paths.Contains(resolved))
                paths.Add(resolved);
        }

        return paths;
    }

    private static PluginInterfaceMetadata? ParseForeignInterface(
        string pluginRoot,
        JsonNode? node,
        string? pluginId,
        string manifestPath,
        List<PluginDiagnostic> diagnostics)
    {
        if (node is not JsonObject source)
            return null;

        var normalized = (JsonObject)source.DeepClone();
        if (normalized["defaultPrompt"] is JsonArray prompts)
            normalized["defaultPrompt"] = prompts.OfType<JsonValue>()
                .Select(prompt => prompt.TryGetValue<string>(out var text) ? text : null)
                .FirstOrDefault(text => !string.IsNullOrWhiteSpace(text));

        RawPluginInterface? raw;
        try
        {
            raw = normalized.Deserialize<RawPluginInterface>(JsonOptions);
        }
        catch (JsonException ex)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginManifest",
                $"Plugin interface is invalid: {ex.Message}",
                pluginId,
                path: manifestPath));
            return null;
        }

        return ParseInterface(pluginRoot, raw, pluginId, manifestPath, diagnostics);
    }

    private static void AddUnsupportedContributionDiagnostics(
        JsonObject manifest,
        string? pluginId,
        string manifestPath,
        List<PluginDiagnostic> diagnostics)
    {
        foreach (var field in UnsupportedContributionFields)
        {
            if (!manifest.ContainsKey(field))
                continue;

            diagnostics.Add(PluginDiagnostic.Warning(
                "UnsupportedPluginContribution",
                $"Plugin contribution '{field}' is not supported by DotCraft and is not loaded.",
                pluginId,
                path: manifestPath,
                parameters: new Dictionary<string, JsonElement>(StringComparer.Ordinal)
                {
                    ["field"] = JsonSerializer.SerializeToElement(field)
                }));
        }
    }

    private static PluginSettingsSchema? ParseForeignUserConfig(
        JsonNode? node,
        string? pluginId,
        string manifestPath,
        List<PluginDiagnostic> diagnostics)
    {
        if (node is null)
            return null;

        if (node is not JsonObject map)
        {
            diagnostics.Add(PluginDiagnostic.Error(
                "InvalidPluginSettingsSchema",
                "Manifest field 'userConfig' must be a JSON object.",
                pluginId,
                path: manifestPath));
            return null;
        }

        if (map.Count == 0)
            return null;

        var initialDiagnosticCount = diagnostics.Count;
        var fields = new List<PluginSettingsField>();
        var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (rawKey, entryNode) in map)
        {
            var key = rawKey.Trim();
            if (string.IsNullOrWhiteSpace(key))
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginSettingsField",
                    "Plugin settings field key is required.",
                    pluginId,
                    path: manifestPath));
                continue;
            }
            if (!keys.Add(key))
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "DuplicatePluginSettingsField",
                    $"Plugin settings field '{key}' is duplicated case-insensitively.",
                    pluginId,
                    path: manifestPath));
                continue;
            }
            if (entryNode is not JsonObject entry)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginSettingsField",
                    $"Plugin settings field '{key}' must be a JSON object.",
                    pluginId,
                    path: manifestPath));
                continue;
            }
            if (entry["sensitive"] is { } sensitiveNode
                && (sensitiveNode is not JsonValue sensitiveValue
                    || !sensitiveValue.TryGetValue<bool>(out var isSensitive)
                    || isSensitive))
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "UnsupportedPluginSettingsField",
                    $"Plugin settings field '{key}' is marked sensitive and cannot be stored as plain plugin configuration.",
                    pluginId,
                    path: manifestPath));
                continue;
            }

            string? mappedType;
            if (entry["type"] is null)
            {
                mappedType = "text";
            }
            else if (ReadString(entry, "type")?.Trim() is { } declaredType)
            {
                mappedType = declaredType switch
                {
                    "string" or "directory" or "file" => "text",
                    "number" => "number",
                    "boolean" => "bool",
                    _ => null
                };
            }
            else
            {
                mappedType = null;
            }

            if (mappedType is null)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginSettingsFieldType",
                    $"Plugin settings field '{key}' has unsupported type '{entry["type"]}'.",
                    pluginId,
                    path: manifestPath));
                continue;
            }

            if (!TryReadOptionalNumber(entry["min"], out var min)
                || !TryReadOptionalNumber(entry["max"], out var max)
                || mappedType != "number" && (min != null || max != null)
                || min > max)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginSettingsFieldConstraints",
                    $"Plugin settings field '{key}' has constraints that do not apply to type '{mappedType}'.",
                    pluginId,
                    path: manifestPath));
                continue;
            }

            var field = new PluginSettingsField
            {
                Key = key,
                Type = mappedType,
                Title = NormalizeOptional(ReadString(entry, "title")),
                Description = NormalizeOptional(ReadString(entry, "description")),
                DefaultValue = entry["default"] is { } defaultNode
                    ? JsonSerializer.SerializeToElement(defaultNode)
                    : null,
                Min = min,
                Max = max
            };
            if (field.DefaultValue is { } defaultValue)
            {
                try
                {
                    PluginSettingsValidation.ValidateValue(field, defaultValue, "InvalidPluginSettingsDefaultValue");
                }
                catch (PluginConfigException exception)
                {
                    diagnostics.Add(PluginDiagnostic.Error(
                        exception.Code,
                        exception.Message,
                        pluginId,
                        path: manifestPath));
                    continue;
                }
            }

            fields.Add(field);
        }

        return diagnostics.Count == initialDiagnosticCount
            ? new PluginSettingsSchema { Path = Path.GetFullPath(manifestPath), Fields = fields }
            : null;
    }

    private static bool TryReadOptionalNumber(JsonNode? node, out double? number)
    {
        if (node is null)
        {
            number = null;
            return true;
        }
        if (node is JsonValue value && value.TryGetValue<double>(out var parsed) && double.IsFinite(parsed))
        {
            number = parsed;
            return true;
        }

        number = null;
        return false;
    }

    private static string? ReadString(JsonObject obj, string name) =>
        obj[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
