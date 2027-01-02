using System.Text.Json.Nodes;
using DotCraft.Plugins;
using DotCraft.Sessions;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal static class AppServerHistoryPayloadProjector
{
    public static SessionItem ProjectBaseHistoryItem(string turnId, SessionItem item)
    {
        switch (item.Payload)
        {
            case UserMessagePayload user:
            {
                var deferredParts = DeferUserInputImages(turnId, item.Id, user.NativeInputParts);
                if (user.MaterializedInputParts is null && deferredParts is null)
                    return item;
                return WithPayload(item, user with
                {
                    MaterializedInputParts = null,
                    NativeInputParts = deferredParts ?? user.NativeInputParts
                });
            }
            case ImageGenerationPayload image when !string.IsNullOrWhiteSpace(image.Result):
            {
                var mediaType = string.IsNullOrWhiteSpace(image.MediaType) ? "image/png" : image.MediaType;
                return WithPayload(item, image with
                {
                    Result = null,
                    ImageRef = new ThreadImageReference(turnId, item.Id, 0, mediaType)
                });
            }
            case ToolResultPayload tool when DeferContentImages(turnId, item.Id, tool.ContentItems) is { } deferred:
                return WithPayload(item, tool with { ContentItems = deferred });
            case McpToolCallPayload mcp when DeferContentImages(turnId, item.Id, mcp.ModelContentItems) is { } deferred:
                return WithPayload(item, mcp with { ModelContentItems = deferred });
            case DynamicToolCallPayload dynamic when DeferContentImages(turnId, item.Id, dynamic.ContentItems) is { } deferred:
                return WithPayload(item, dynamic with { ContentItems = deferred });
            default:
                return item;
        }
    }

    public static IReadOnlyList<(string TurnId, SessionItem Item, bool OutputDeferred)> ProjectHistoryEntries(
        IReadOnlyList<ThreadHistoryItem> entries,
        Contract.ThreadItemOutputDeferral? deferOutput)
    {
        var deferCommands = deferOutput?.CommandExecution == true;
        var deferMcp = deferOutput?.McpToolCall == true;
        HashSet<string>? deferredShellCallIds = null;
        if (deferCommands)
        {
            foreach (var entry in entries)
            {
                if (entry.Item.Payload is CommandExecutionPayload cmd
                    && IsDeferrableCommandExecution(entry.Item, cmd)
                    && !string.IsNullOrWhiteSpace(cmd.CallId))
                {
                    deferredShellCallIds ??= new HashSet<string>(StringComparer.Ordinal);
                    deferredShellCallIds.Add(cmd.CallId);
                }
            }
        }

        var projected = new List<(string TurnId, SessionItem Item, bool OutputDeferred)>(entries.Count);
        foreach (var entry in entries)
        {
            var item = ProjectBaseHistoryItem(entry.TurnId, entry.Item);
            var outputDeferred = false;
            if (deferCommands || deferMcp)
            {
                (item, outputDeferred) = DeferItemOutput(item, deferCommands, deferMcp, deferredShellCallIds);
            }
            projected.Add((entry.TurnId, item, outputDeferred));
        }
        return projected;
    }

    private static (SessionItem Item, bool OutputDeferred) DeferItemOutput(
        SessionItem item,
        bool deferCommands,
        bool deferMcp,
        HashSet<string>? deferredShellCallIds)
    {
        switch (item.Payload)
        {
            case CommandExecutionPayload cmd when deferCommands && IsDeferrableCommandExecution(item, cmd):
                return (WithPayload(item, cmd with { AggregatedOutput = string.Empty }), true);

            case ToolResultPayload tool when deferCommands
                && deferredShellCallIds is not null
                && item.Status == ItemStatus.Completed
                && tool.Success
                && string.IsNullOrEmpty(tool.ErrorCode)
                && string.IsNullOrEmpty(tool.ErrorMessage)
                && !string.IsNullOrWhiteSpace(tool.CallId)
                && deferredShellCallIds.Contains(tool.CallId)
                && (!string.IsNullOrEmpty(tool.Result) || tool.StructuredContent is not null):
                return (WithPayload(item, tool with
                {
                    Result = string.Empty,
                    ContentItems = null,
                    StructuredContent = null
                }), true);

            case McpToolCallPayload mcp when deferMcp && IsDeferrableMcpToolCall(item, mcp):
                return (WithPayload(item, mcp with
                {
                    Content = new JsonArray(),
                    ModelContentItems = null
                }), true);

            default:
                return (item, false);
        }
    }

    private static bool IsDeferrableCommandExecution(SessionItem item, CommandExecutionPayload cmd) =>
        item.Status == ItemStatus.Completed
        && string.Equals(cmd.Status, "completed", StringComparison.OrdinalIgnoreCase)
        && cmd.ExitCode == 0
        && !string.IsNullOrEmpty(cmd.AggregatedOutput);

    private static bool IsDeferrableMcpToolCall(SessionItem item, McpToolCallPayload mcp)
    {
        if (item.Status != ItemStatus.Completed
            || !string.Equals(mcp.Status, "completed", StringComparison.OrdinalIgnoreCase)
            || mcp.Success == false
            || !string.IsNullOrEmpty(mcp.ErrorMessage)
            || !string.IsNullOrEmpty(mcp.McpAppResourceUri)
            || mcp.StructuredContent is not null
            || mcp.Meta is not null)
        {
            return false;
        }

        if (mcp.ModelContentItems is { Count: > 0 }
            && mcp.ModelContentItems.Any(entry => !string.Equals(entry.Type, "text", StringComparison.OrdinalIgnoreCase)))
        {
            return false;
        }

        return IsDeferrablePlainTextMcpContent(mcp.Content);
    }

    private static bool IsDeferrablePlainTextMcpContent(JsonNode? content)
    {
        if (content is not JsonArray blocks || blocks.Count == 0)
            return false;

        var hasText = false;
        foreach (var node in blocks)
        {
            if (node is not JsonObject obj
                || obj["type"] is not JsonValue typeValue
                || !typeValue.TryGetValue<string>(out var type)
                || !string.Equals(type, "text", StringComparison.Ordinal)
                || obj["text"] is not JsonValue textValue
                || !textValue.TryGetValue<string>(out var text))
            {
                return false;
            }
            foreach (var prop in obj)
            {
                if (!string.Equals(prop.Key, "type", StringComparison.Ordinal)
                    && !string.Equals(prop.Key, "text", StringComparison.Ordinal))
                {
                    return false;
                }
            }
            if (!string.IsNullOrEmpty(text))
                hasText = true;
        }
        return hasText;
    }

    private static IReadOnlyList<SessionInputPart>? DeferUserInputImages(
        string turnId,
        string itemId,
        IReadOnlyList<SessionInputPart>? parts)
    {
        if (parts is not { Count: > 0 })
            return null;

        List<SessionInputPart>? updated = null;
        for (var i = 0; i < parts.Count; i++)
        {
            var part = parts[i];
            if (!string.Equals(part.Type, "image", StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(part.Url))
            {
                continue;
            }

            if (!ThreadImageReference.TryGetHistoryImageMediaType(part.Url, part.MimeType, out var mediaType))
                continue;

            updated ??= [.. parts];
            updated[i] = part with
            {
                Url = null,
                ImageRef = new ThreadImageReference(turnId, itemId, i, mediaType)
            };
        }

        return updated;
    }

    private static IReadOnlyList<PluginFunctionContentItem>? DeferContentImages(
        string turnId,
        string itemId,
        IReadOnlyList<PluginFunctionContentItem>? contentItems)
    {
        if (contentItems is not { Count: > 0 })
            return null;

        List<PluginFunctionContentItem>? updated = null;
        for (var i = 0; i < contentItems.Count; i++)
        {
            var entry = contentItems[i];
            if (!string.Equals(entry.Type, "image", StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(entry.DataBase64))
            {
                continue;
            }

            updated ??= [.. contentItems];
            updated[i] = entry with
            {
                DataBase64 = null,
                ImageRef = new ThreadImageReference(
                    turnId,
                    itemId,
                    i,
                    string.IsNullOrWhiteSpace(entry.MediaType) ? "image/png" : entry.MediaType)
            };
        }

        return updated;
    }

    internal static SessionItem WithPayload(SessionItem item, object payload) => new()
    {
        Id = item.Id,
        TurnId = item.TurnId,
        Type = item.Type,
        Status = item.Status,
        CreatedAt = item.CreatedAt,
        CompletedAt = item.CompletedAt,
        InvocationOrigin = item.InvocationOrigin,
        InvocationSourceId = item.InvocationSourceId,
        FreeformCall = item.FreeformCall,
        Payload = payload
    };
}
