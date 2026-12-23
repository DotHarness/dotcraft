using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Plugins;

namespace DotCraft.Sessions;

internal static class RolloutPersistencePolicy
{
    public const int CommandOutputMaxBytes = 64 * 1024;
    public const int ToolResultMaxBytes = 64 * 1024;
    public const int ToolErrorMaxBytes = 64 * 1024;
    public const int ToolArgumentsMaxBytes = 256 * 1024;

    private const int ArgumentsPreviewMaxBytes = 4096;

    public static SessionTurn CapTurnItemsForPersistence(SessionTurn turn)
    {
        List<SessionItem>? updated = null;
        for (var i = 0; i < turn.Items.Count; i++)
        {
            var original = turn.Items[i];
            var capped = CapItemPayloadForPersistence(original);
            if (!ReferenceEquals(original, capped))
            {
                updated ??= [.. turn.Items];
                updated[i] = capped;
            }
        }

        if (updated == null)
            return turn;

        turn.Items = updated;
        return turn;
    }

    public static SessionItem CapItemPayloadForPersistence(SessionItem item) =>
        item.Payload switch
        {
            CommandExecutionPayload cmd => CapCommandExecution(item, cmd),
            ToolResultPayload result => CapToolResult(item, result),
            ToolCallPayload call => CapToolCall(item, call),
            DynamicToolCallPayload dynamicCall => CapDynamicToolCall(item, dynamicCall),
            ToolExecutionPayload exec => CapToolExecution(item, exec),
            _ => item
        };

    private static SessionItem CapCommandExecution(SessionItem item, CommandExecutionPayload payload)
    {
        if (Encoding.UTF8.GetByteCount(payload.AggregatedOutput) <= CommandOutputMaxBytes)
            return item;

        var capped = payload with
        {
            AggregatedOutput = TruncateUtf8HeadTail(payload.AggregatedOutput, CommandOutputMaxBytes),
            OriginalOutputChars = payload.OriginalOutputChars ?? payload.AggregatedOutput.Length,
            Truncated = true
        };
        return CloneWithPayload(item, capped);
    }

    private static SessionItem CapToolResult(SessionItem item, ToolResultPayload payload)
    {
        var changed = false;
        var result = payload.Result;
        if (Encoding.UTF8.GetByteCount(result) > ToolResultMaxBytes)
        {
            result = TruncateUtf8HeadTail(result, ToolResultMaxBytes);
            changed = true;
        }

        var errorMessage = payload.ErrorMessage;
        if (!string.IsNullOrEmpty(errorMessage) && Encoding.UTF8.GetByteCount(errorMessage) > ToolErrorMaxBytes)
        {
            errorMessage = TruncateUtf8HeadTail(errorMessage, ToolErrorMaxBytes);
            changed = true;
        }

        IReadOnlyList<PluginFunctionContentItem>? contentItems = payload.ContentItems;
        if (contentItems is { Count: > 0 })
        {
            List<PluginFunctionContentItem>? updatedItems = null;
            for (var i = 0; i < contentItems.Count; i++)
            {
                var contentItem = contentItems[i];
                if (!string.IsNullOrEmpty(contentItem.Text)
                    && Encoding.UTF8.GetByteCount(contentItem.Text) > ToolResultMaxBytes)
                {
                    updatedItems ??= [.. contentItems];
                    updatedItems[i] = contentItem with
                    {
                        Text = TruncateUtf8HeadTail(contentItem.Text, ToolResultMaxBytes)
                    };
                }
            }

            if (updatedItems != null)
            {
                contentItems = updatedItems;
                changed = true;
            }
        }

        var structuredContent = payload.StructuredContent;
        if (structuredContent != null)
        {
            var raw = structuredContent.ToJsonString();
            var rawBytes = Encoding.UTF8.GetByteCount(raw);
            if (rawBytes > ToolResultMaxBytes)
            {
                structuredContent = new JsonObject
                {
                    ["_truncated"] = true,
                    ["_originalBytes"] = rawBytes,
                    ["_preview"] = TruncateUtf8HeadTail(raw, ArgumentsPreviewMaxBytes)
                };
                changed = true;
            }
        }

        if (!changed)
            return item;

        return CloneWithPayload(item, payload with
        {
            Result = result,
            ErrorMessage = errorMessage,
            ContentItems = contentItems,
            StructuredContent = structuredContent
        });
    }

    private static SessionItem CapToolCall(SessionItem item, ToolCallPayload payload)
    {
        var cappedArgs = CapArgumentsObject(payload.Arguments);
        return ReferenceEquals(cappedArgs, payload.Arguments)
            ? item
            : CloneWithPayload(item, payload with { Arguments = cappedArgs });
    }

    private static SessionItem CapDynamicToolCall(SessionItem item, DynamicToolCallPayload payload)
    {
        var cappedArgs = CapArgumentsObject(payload.Arguments);
        return ReferenceEquals(cappedArgs, payload.Arguments)
            ? item
            : CloneWithPayload(item, payload with { Arguments = cappedArgs });
    }

    private static SessionItem CapToolExecution(SessionItem item, ToolExecutionPayload payload)
    {
        var changed = false;
        var preview = payload.ResultPreview;
        if (!string.IsNullOrEmpty(preview) && Encoding.UTF8.GetByteCount(preview) > ToolResultMaxBytes)
        {
            preview = TruncateUtf8HeadTail(preview, ToolResultMaxBytes);
            changed = true;
        }

        var error = payload.ErrorMessage;
        if (!string.IsNullOrEmpty(error) && Encoding.UTF8.GetByteCount(error) > ToolErrorMaxBytes)
        {
            error = TruncateUtf8HeadTail(error, ToolErrorMaxBytes);
            changed = true;
        }

        return !changed
            ? item
            : CloneWithPayload(item, payload with { ResultPreview = preview, ErrorMessage = error });
    }

    private static JsonObject? CapArgumentsObject(JsonObject? arguments)
    {
        if (arguments == null)
            return null;

        var raw = arguments.ToJsonString();
        var rawBytes = Encoding.UTF8.GetByteCount(raw);
        if (rawBytes <= ToolArgumentsMaxBytes)
            return arguments;

        return new JsonObject
        {
            ["_truncated"] = true,
            ["_originalBytes"] = rawBytes,
            ["_preview"] = TruncateUtf8HeadTail(raw, ArgumentsPreviewMaxBytes)
        };
    }

    private static SessionItem CloneWithPayload(SessionItem item, object payload) => new()
    {
        Id = item.Id,
        TurnId = item.TurnId,
        Type = item.Type,
        Status = item.Status,
        CreatedAt = item.CreatedAt,
        CompletedAt = item.CompletedAt,
        Payload = payload
    };

    private static string TruncateUtf8HeadTail(string value, int maxBytes)
    {
        var marker = $"\n... [truncated from {value.Length} chars] ...\n";
        var markerBytes = Encoding.UTF8.GetByteCount(marker);

        var remaining = maxBytes - markerBytes;
        var headBudget = remaining / 2;
        var tailBudget = remaining - headBudget;
        var head = SlicePrefixUtf8(value, headBudget);
        var tail = SliceSuffixUtf8(value, tailBudget);
        return string.Concat(head, marker, tail);
    }

    private static string SlicePrefixUtf8(string value, int maxBytes)
    {
        var bytes = 0;
        var index = 0;
        while (index < value.Length)
        {
            var step = char.IsHighSurrogate(value[index]) && index + 1 < value.Length && char.IsLowSurrogate(value[index + 1]) ? 2 : 1;
            var charBytes = Encoding.UTF8.GetByteCount(value.AsSpan(index, step));
            if (bytes + charBytes > maxBytes)
                break;
            bytes += charBytes;
            index += step;
        }
        return value[..index];
    }

    private static string SliceSuffixUtf8(string value, int maxBytes)
    {
        var bytes = 0;
        var index = value.Length;
        while (index > 0)
        {
            var step = index >= 2 && char.IsLowSurrogate(value[index - 1]) && char.IsHighSurrogate(value[index - 2]) ? 2 : 1;
            var charBytes = Encoding.UTF8.GetByteCount(value.AsSpan(index - step, step));
            if (bytes + charBytes > maxBytes)
                break;
            bytes += charBytes;
            index -= step;
        }
        return value[index..];
    }
}
