using System.Text.Json;
using DotCraft.Sessions.Wire;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;

namespace DotCraft.Mcp;

internal sealed record McpToolDescriptor(
    string Name, string Description, JsonElement Input, JsonElement? Output, McpAppToolMetadata Metadata,
    ToolAnnotations? Hints, bool IsSettingsTool, IReadOnlyDictionary<string, JsonElement> Annotations, string? Instructions,
    bool AlwaysLoad = false)
{
    public McpCatalogTool Project(McpServerConfig config) => new(
        Name, Description, Input, Output, Metadata,
        new ToolPolicyHints(
            RequiresApproval: !IsSettingsTool && McpLiveToolCatalogReader.RequiresApproval(config.ApprovalModeFor(Name), Hints),
            ReadOnly: Hints?.ReadOnlyHint == true,
            Destructive: Hints?.DestructiveHint != false,
            OpenWorld: Hints?.OpenWorldHint != false),
        Annotations, Instructions, AlwaysLoad);
}

internal static class McpLiveToolCatalogReader
{
    internal static McpToolDescriptor[] Describe(IReadOnlyList<AIFunction> functions, McpClient? client)
    {
        var settings = McpSettingsExtension.Read(client?.ServerCapabilities);
        return functions.OrderBy(tool => tool.Name, StringComparer.Ordinal).Select(function =>
        {
            var raw = (function as McpClientTool)?.ProtocolTool;
            if (!McpAppMetadataParser.TryParseToolMetadata(raw?.Meta, out var metadata))
                metadata = new McpAppToolMetadata(null, McpAppVisibility.None);
            var annotations = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
            if (raw?.Annotations is { } hints)
                annotations["mcp/toolAnnotations"] = JsonSerializer.SerializeToElement(hints, SessionWireJsonOptions.Default);
            return new McpToolDescriptor(function.Name,
                string.IsNullOrWhiteSpace(function.Description) ? function.Name : function.Description,
                function.JsonSchema.Clone(), function.ReturnJsonSchema?.Clone(), metadata, raw?.Annotations,
                IsUserSettingsTool(settings, function.Name, metadata), annotations, client?.ServerInstructions,
                IsAlwaysLoad(raw?.Meta));
        }).ToArray();
    }

    internal static bool IsAlwaysLoad(System.Text.Json.Nodes.JsonObject? meta) =>
        meta?["anthropic/alwaysLoad"] is System.Text.Json.Nodes.JsonValue flag
        && flag.TryGetValue<bool>(out var alwaysLoad)
        && alwaysLoad;

    internal static McpToolCatalog Bind(McpClientManager manager, McpServerConfig config,
        IReadOnlyList<McpToolDescriptor> descriptors, long generation, bool cached)
    {
        var tools = descriptors.Where(tool => config.ContributesTool(tool.Name))
            .Select(tool => tool.Project(config)).ToArray();
        var cachedTools = cached ? tools.ToDictionary(tool => tool.SourceToolName, StringComparer.Ordinal) : null;
        var name = config.Name;
        return new McpToolCatalog($"server:{name}", name, config.Origin.DeclaredName, config.Origin.Kind, tools,
            (id, rawName) => new ToolRuntimeBinding(
                new RuntimeBindingId($"mcp:{name}:{rawName}:{generation}"), id,
                new McpToolRuntime(manager, name, rawName, generation),
                new McpGenerationLease(manager, name, generation, cachedTools?[rawName]),
                $"mcp:{name}:{generation}", generation,
                timeout: config.ToolTimeoutSec is > 0 ? TimeSpan.FromSeconds(config.ToolTimeoutSec.Value) : null),
            PluginId: config.Origin.PluginId);
    }

    internal static bool IsUserSettingsTool(
        (string ReadTool, string UpdateTool)? settings,
        string toolName,
        McpAppToolMetadata metadata) =>
        settings is { } declared
        && (toolName == declared.ReadTool || toolName == declared.UpdateTool)
        && !metadata.Visibility.HasFlag(McpAppVisibility.Model);

    internal static bool RequiresApproval(McpToolApprovalMode mode, ToolAnnotations? hints) => mode switch
    {
        McpToolApprovalMode.Approve => false,
        McpToolApprovalMode.Prompt => true,
        McpToolApprovalMode.Writes => hints?.ReadOnlyHint != true,
        _ => hints?.DestructiveHint == true
             || (hints?.ReadOnlyHint != true && (hints?.DestructiveHint != false || hints?.OpenWorldHint != false))
    };
}
