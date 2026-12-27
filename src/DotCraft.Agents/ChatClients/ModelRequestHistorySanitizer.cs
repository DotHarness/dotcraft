using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

/// <summary>
/// Repairs model-visible chat history so strict providers never receive half of a tool-use pair.
/// </summary>
public static class ModelRequestHistorySanitizer
{
    internal const string SyntheticToolResultText =
        "Tool result unavailable: DotCraft repaired an incomplete historical tool call. " +
        "The tool was not executed or its result was not persisted. Continue from the latest user request and retry if needed.";

    public static IReadOnlyList<ChatMessage> Sanitize(IReadOnlyList<ChatMessage> messages) =>
        Sanitize(messages, AgentHistoryRuntimeScope.Current?.Origin);

    public static IReadOnlyList<ChatMessage> Sanitize(
        IReadOnlyList<ChatMessage> messages,
        ProviderMessageOrigin? target)
    {
        if (target is not null)
            messages = ProviderMessageProjection.Project(messages, target);

        List<ChatMessage>? repaired = null;
        List<FunctionCallContent>? calls = null;
        Dictionary<string, FunctionResultContent>? results = null;
        for (var i = 0; i < messages.Count; i++)
        {
            var message = messages[i];
            repaired?.Add(message);
            if (message.Role != ChatRole.Assistant)
                continue;

            calls?.Clear();
            var contents = message.Contents;
            for (var j = 0; j < contents.Count; j++)
            {
                if (contents[j] is FunctionCallContent { CallId.Length: > 0 } call)
                    (calls ??= []).Add(call);
            }
            if (calls is not { Count: > 0 })
                continue;

            var start = i + 1;
            while (i + 1 < messages.Count && messages[i + 1].Role == ChatRole.Tool)
                i++;

            if (i < start)
            {
                repaired ??= CopyPrefix(messages, start);
                repaired.Add(CreateSyntheticToolMessage(calls));
                continue;
            }

            var first = messages[start];
            if (i == start && calls.Count == 1
                && first.Contents is [FunctionResultContent result] && result.CallId == calls[0].CallId)
            {
                repaired?.Add(first);
                continue;
            }

            var tool = RepairToolMessages(messages, start, i, calls, results ??= new(StringComparer.Ordinal));
            if (!ReferenceEquals(tool, first))
                repaired ??= CopyPrefix(messages, start);
            repaired?.Add(tool);
        }

        return repaired ?? messages;
    }

    private static List<ChatMessage> CopyPrefix(IReadOnlyList<ChatMessage> messages, int count)
    {
        var result = new List<ChatMessage>(messages.Count + 1);
        for (var i = 0; i < count; i++)
            result.Add(messages[i]);
        return result;
    }

    private static ChatMessage RepairToolMessages(
        IReadOnlyList<ChatMessage> messages,
        int start,
        int end,
        List<FunctionCallContent> calls,
        Dictionary<string, FunctionResultContent> results)
    {
        results.Clear();
        var first = messages[start];
        var paired = start == end && first.Contents.Count == calls.Count;
        for (var i = start; i <= end; i++)
        {
            var contents = messages[i].Contents;
            for (var j = 0; j < contents.Count; j++)
            {
                if (contents[j] is not FunctionResultContent { CallId.Length: > 0 } result
                    || !results.TryAdd(result.CallId, result)
                    || (paired && result.CallId != calls[j].CallId))
                    paired = false;
            }
        }

        if (paired)
            return first;

        var repaired = new List<AIContent>(calls.Count);
        foreach (var call in calls)
            repaired.Add(results.TryGetValue(call.CallId, out var result) ? result : CreateSyntheticResult(call.CallId));
        return CloneWithContents(first, repaired);
    }

    internal static ChatMessage CreateSyntheticToolMessage(IEnumerable<FunctionCallContent> calls) =>
        new(ChatRole.Tool, calls.Select(call => (AIContent)CreateSyntheticResult(call.CallId)).ToList());

    private static FunctionResultContent CreateSyntheticResult(string callId) =>
        new(callId, SyntheticToolResultText);

    private static ChatMessage CloneWithContents(ChatMessage message, IList<AIContent> contents) =>
        new(message.Role, contents)
        {
            AdditionalProperties = message.AdditionalProperties,
            AuthorName = message.AuthorName,
            CreatedAt = message.CreatedAt,
            MessageId = message.MessageId
        };
}
