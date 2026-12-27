using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Agents;

internal static class ResponsesCompactionHistory
{
    internal const int RetainedTokenBudget = 64_000;

    internal static IReadOnlyList<JsonElement> Build(
        IReadOnlyList<ProviderHistoryItem> input,
        JsonElement compaction,
        int tokenBudget = RetainedTokenBudget)
    {
        var retained = new List<JsonElement>();
        long remaining = Math.Max(0, tokenBudget);
        foreach (var entry in input.Reverse())
        {
            var item = entry.Payload;
            if (!IsRetainedMessage(item))
                continue;
            if (remaining <= 0)
                break;
            var tokens = Estimate(item);
            if (tokens <= remaining)
            {
                retained.Add(item.Clone());
                remaining -= tokens;
                continue;
            }

            if (TruncateBoundary(item, remaining) is { } boundary)
                retained.Add(boundary);
            break;
        }
        retained.Reverse();
        retained.Add(compaction.Clone());
        return retained;
    }

    internal static IReadOnlyList<JsonElement> InstallContext(
        ProviderNativeCompactionReplacement replacement, bool useUniqueUserItemIds = false)
    {
        var previous = replacement.PreviousContext.SelectMany(message =>
        {
            var preservedId = OpenAIResponsesItemIdentity.GetPreservedMessageId(message);
            return ResponsesToolSearchMapper.BuildInputItems([message], null).Input
                .Select(item => (Item: JsonSerializer.SerializeToElement(item), PreservedId: preservedId));
        }).ToArray();
        var history = replacement.Items
            .Select(static item => item.Payload)
            .Where(item => !previous.Any(context => SameMessage(item, context.Item, context.PreservedId)))
            .ToList();
        var initialContext = ResponsesToolSearchMapper.BuildInputItems(
                replacement.InitialContext, null, itemOrdinalOffset: history.Count).Input
            .Select(static item => JsonSerializer.SerializeToElement(item));
        var insertionIndex = history.FindLastIndex(item => IsMessage(item, "user"));
        if (insertionIndex < 0)
        {
            insertionIndex = history.FindLastIndex(item =>
                item.TryGetProperty("type", out var type)
                && type.GetString() is "compaction" or "context_compaction");
        }
        history.InsertRange(insertionIndex < 0 ? history.Count : insertionIndex, initialContext);
        if (replacement.PendingInput.Count > 0)
        {
            var pending = ResponsesToolSearchMapper.BuildInputItems(
                replacement.PendingInput, null, itemOrdinalOffset: history.Count, useUniqueUserItemIds: useUniqueUserItemIds);
            history.AddRange(pending.Input.Select(static item => JsonSerializer.SerializeToElement(item)));
        }
        return history;
    }

    private static bool SameMessage(JsonElement item, JsonElement context, string? preservedId) =>
        item.TryGetProperty("type", out var type) && type.GetString() == "message"
        && item.TryGetProperty("role", out var role)
        && context.TryGetProperty("role", out var contextRole)
        && JsonElement.DeepEquals(role, contextRole)
        && (preservedId != null
            && item.TryGetProperty("id", out var id)
            && id.GetString() == preservedId
            || item.TryGetProperty("content", out var content)
            && context.TryGetProperty("content", out var contextContent)
            && JsonElement.DeepEquals(content, contextContent));

    private static bool IsMessage(JsonElement item, string role) =>
        item.TryGetProperty("type", out var type) && type.GetString() == "message"
        && item.TryGetProperty("role", out var itemRole) && itemRole.GetString() == role;

    internal static bool IsRetainedMessage(JsonElement item) =>
        item.ValueKind == JsonValueKind.Object
        && item.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
        && type.GetString() == "message"
        && item.TryGetProperty("role", out var role) && role.ValueKind == JsonValueKind.String
        && role.GetString() is "user" or "developer";

    private static JsonElement? TruncateBoundary(JsonElement item, long budget)
    {
        var message = JsonNode.Parse(item.GetRawText())!.AsObject();
        if (message["content"] is not JsonArray content)
            return null;
        var retained = new JsonArray();
        message["content"] = retained;
        foreach (var original in content.Reverse())
        {
            var candidate = original?.DeepClone();
            retained.Insert(0, candidate);
            if (Estimate(message) <= budget)
                continue;
            if (candidate is JsonObject part
                && part["type"]?.GetValue<string>() is "input_text" or "output_text"
                && part["text"] is JsonValue value && value.TryGetValue<string>(out var text))
            {
                var low = 0;
                var high = text.Length;
                while (low < high)
                {
                    var middle = low + (high - low + 1) / 2;
                    part["text"] = Prefix(text, middle);
                    if (Estimate(message) <= budget)
                        low = middle;
                    else
                        high = middle - 1;
                }
                part["text"] = Prefix(text, low);
                if (low > 0 && Estimate(message) <= budget)
                    break;
            }
            retained.RemoveAt(0);
            break;
        }
        return retained.Count > 0 && Estimate(message) <= budget
            ? JsonSerializer.SerializeToElement(message) : null;
    }

    private static string Prefix(string text, int length)
    {
        if (length > 0 && length < text.Length && char.IsHighSurrogate(text[length - 1]))
            length--;
        return text[..length];
    }

    private static long Estimate(JsonNode item) => Estimate(JsonSerializer.SerializeToElement(item));

    private static long Estimate(JsonElement item) =>
        OpenAIResponsesNativeTokenEstimator.Estimate([item], [], null);
}
