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

    public static SessionTurn CapTurnItemsForPersistence(
        SessionTurn turn,
        RolloutImageBlobStore? blobStore = null)
    {
        List<SessionItem>? updated = null;
        for (var i = 0; i < turn.Items.Count; i++)
        {
            var original = turn.Items[i];
            var capped = CapItemPayloadForPersistence(original, blobStore);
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

    public static SessionItem CapItemPayloadForPersistence(
        SessionItem item,
        RolloutImageBlobStore? blobStore = null) =>
        item.Payload switch
        {
            CommandExecutionPayload cmd => CapCommandExecution(item, cmd),
            ToolResultPayload result => CapToolResult(item, result, blobStore),
            ToolCallPayload call => CapToolCall(item, call),
            McpToolCallPayload mcpCall => CapMcpToolCall(item, mcpCall, blobStore),
            DynamicToolCallPayload dynamicCall => CapDynamicToolCall(item, dynamicCall, blobStore),
            ImageGenerationPayload image => CapImageGeneration(item, image, blobStore),
            ToolExecutionPayload exec => CapToolExecution(item, exec),
            _ => item
        };

    public static ThreadRolloutRecord ExternalizeRecordImages(
        ThreadRolloutRecord record,
        RolloutImageBlobStore blobStore)
    {
        if (record.ItemAppended is { Item: { } appendedItem } itemAppended)
        {
            var updated = CapItemPayloadForPersistence(appendedItem, blobStore);
            if (!ReferenceEquals(updated, appendedItem))
            {
                return new ThreadRolloutRecord
                {
                    Kind = record.Kind,
                    Timestamp = record.Timestamp,
                    ItemAppended = new ItemAppendedPayload
                    {
                        TurnId = itemAppended.TurnId,
                        Item = updated
                    }
                };
            }
        }
        else if (record.TurnStateReplaced is { Turn: { } replacedTurn } turnReplaced)
        {
            var copy = replacedTurn.Snapshot();
            CapTurnItemsForPersistence(copy, blobStore);
            return new ThreadRolloutRecord
            {
                Kind = record.Kind,
                Timestamp = record.Timestamp,
                TurnStateReplaced = new TurnStateReplacedPayload
                {
                    ThreadId = turnReplaced.ThreadId,
                    Turn = copy,
                    ThreadStatus = turnReplaced.ThreadStatus,
                    LastActiveAt = turnReplaced.LastActiveAt,
                    DisplayName = turnReplaced.DisplayName
                }
            };
        }

        return record;
    }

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

    private static SessionItem CapToolResult(
        SessionItem item,
        ToolResultPayload payload,
        RolloutImageBlobStore? blobStore)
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

        var contentItems = payload.ContentItems;
        if (contentItems is [{ Type: "text" } text] && ReferenceEquals(text.Text, payload.Result))
        {
            if (!ReferenceEquals(result, payload.Result))
                contentItems = [text with { Text = result }];
        }
        else
        {
            contentItems = CapContentItems(contentItems, blobStore);
        }
        if (!ReferenceEquals(contentItems, payload.ContentItems))
            changed = true;

        var structuredContent = CapStructuredContent(payload.StructuredContent);
        if (!ReferenceEquals(structuredContent, payload.StructuredContent))
            changed = true;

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

    private static SessionItem CapDynamicToolCall(
        SessionItem item,
        DynamicToolCallPayload payload,
        RolloutImageBlobStore? blobStore)
    {
        var contentItems = CapContentItems(payload.ContentItems, blobStore);
        return ReferenceEquals(contentItems, payload.ContentItems)
            ? item
            : CloneWithPayload(item, payload with { ContentItems = contentItems });
    }

    private static SessionItem CapImageGeneration(
        SessionItem item,
        ImageGenerationPayload payload,
        RolloutImageBlobStore? blobStore)
    {
        if (blobStore is null || string.IsNullOrWhiteSpace(payload.Result))
            return item;
        var externalized = blobStore.ExternalizeBase64(payload.Result);
        return string.Equals(externalized, payload.Result, StringComparison.Ordinal)
            ? item
            : CloneWithPayload(item, payload with { Result = externalized });
    }

    private static SessionItem CapToolCall(SessionItem item, ToolCallPayload payload)
    {
        var cappedArgs = CapArgumentsObject(payload.Arguments);
        return ReferenceEquals(cappedArgs, payload.Arguments)
            ? item
            : CloneWithPayload(item, payload with { Arguments = cappedArgs });
    }

    private static SessionItem CapMcpToolCall(
        SessionItem item,
        McpToolCallPayload payload,
        RolloutImageBlobStore? blobStore)
    {
        var changed = false;
        var arguments = CapArgumentsObject(payload.Arguments);
        if (!ReferenceEquals(arguments, payload.Arguments))
            changed = true;

        var content = payload.Content;
        if (content != null)
        {
            var raw = content.ToJsonString();
            if (Encoding.UTF8.GetByteCount(raw) > ToolResultMaxBytes)
            {
                content = new JsonArray
                {
                    new JsonObject
                    {
                        ["type"] = "text",
                        ["text"] = TruncateUtf8HeadTail(raw, ToolResultMaxBytes)
                    }
                };
                changed = true;
            }
        }

        var modelContentItems = CapContentItems(payload.ModelContentItems, blobStore);
        if (!ReferenceEquals(modelContentItems, payload.ModelContentItems))
            changed = true;

        var structuredContent = CapStructuredContent(payload.StructuredContent);
        if (!ReferenceEquals(structuredContent, payload.StructuredContent))
            changed = true;

        var errorMessage = payload.ErrorMessage;
        if (!string.IsNullOrEmpty(errorMessage) && Encoding.UTF8.GetByteCount(errorMessage) > ToolErrorMaxBytes)
        {
            errorMessage = TruncateUtf8HeadTail(errorMessage, ToolErrorMaxBytes);
            changed = true;
        }

        return !changed
            ? item
            : CloneWithPayload(item, payload with
            {
                Arguments = arguments,
                Content = content,
                ModelContentItems = modelContentItems,
                StructuredContent = structuredContent,
                ErrorMessage = errorMessage
            });
    }

    private static IReadOnlyList<PluginFunctionContentItem>? CapContentItems(
        IReadOnlyList<PluginFunctionContentItem>? contentItems,
        RolloutImageBlobStore? blobStore)
    {
        if (contentItems is not { Count: > 0 })
            return contentItems;

        List<PluginFunctionContentItem>? updatedItems = null;
        for (var i = 0; i < contentItems.Count; i++)
        {
            var contentItem = contentItems[i];
            var next = contentItem;
            if (!string.IsNullOrEmpty(next.Text)
                && Encoding.UTF8.GetByteCount(next.Text) > ToolResultMaxBytes)
            {
                next = next with
                {
                    Text = TruncateUtf8HeadTail(next.Text, ToolResultMaxBytes)
                };
            }
            if (blobStore is not null
                && string.Equals(next.Type, "image", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(next.DataBase64))
            {
                var externalized = blobStore.ExternalizeBase64(next.DataBase64);
                if (!string.Equals(externalized, next.DataBase64, StringComparison.Ordinal))
                    next = next with { DataBase64 = externalized };
            }
            if (!ReferenceEquals(next, contentItem))
            {
                updatedItems ??= [.. contentItems];
                updatedItems[i] = next;
            }
        }

        return updatedItems ?? contentItems;
    }

    private static JsonNode? CapStructuredContent(JsonNode? structuredContent)
    {
        if (structuredContent == null
            || (structuredContent is JsonObject obj && obj["kind"]?.ToString() == "fileChange"))
        {
            return structuredContent;
        }

        var raw = structuredContent.ToJsonString();
        var rawBytes = Encoding.UTF8.GetByteCount(raw);
        if (rawBytes <= ToolResultMaxBytes)
            return structuredContent;

        return new JsonObject
        {
            ["_truncated"] = true,
            ["_originalBytes"] = rawBytes,
            ["_preview"] = TruncateUtf8HeadTail(raw, ArgumentsPreviewMaxBytes)
        };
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

    private static SessionItem CloneWithPayload(SessionItem item, object payload)
    {
        var copy = item.Snapshot();
        copy.Payload = payload;
        return copy;
    }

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

    private static ReadOnlySpan<char> SlicePrefixUtf8(ReadOnlySpan<char> value, int maxBytes)
    {
        var bytes = 0;
        var index = 0;
        while (index < value.Length)
        {
            var step = char.IsHighSurrogate(value[index]) && index + 1 < value.Length && char.IsLowSurrogate(value[index + 1]) ? 2 : 1;
            var charBytes = Encoding.UTF8.GetByteCount(value.Slice(index, step));
            if (bytes + charBytes > maxBytes)
                break;
            bytes += charBytes;
            index += step;
        }
        return value[..index];
    }

    private static ReadOnlySpan<char> SliceSuffixUtf8(ReadOnlySpan<char> value, int maxBytes)
    {
        var bytes = 0;
        var index = value.Length;
        while (index > 0)
        {
            var step = index >= 2 && char.IsLowSurrogate(value[index - 1]) && char.IsHighSurrogate(value[index - 2]) ? 2 : 1;
            var charBytes = Encoding.UTF8.GetByteCount(value.Slice(index - step, step));
            if (bytes + charBytes > maxBytes)
                break;
            bytes += charBytes;
            index -= step;
        }
        return value[index..];
    }
}
