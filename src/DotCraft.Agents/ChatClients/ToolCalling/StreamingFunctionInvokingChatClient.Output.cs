using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

public sealed partial class StreamingFunctionInvokingChatClient
{
    private static void CollectFunctionCalls(List<ChatResponseUpdate> updates, List<FunctionCallContent> calls)
    {
        foreach (var content in updates[^1].Contents)
        {
            if (content is FunctionCallContent { InformationalOnly: false } functionCall)
                calls.Add(functionCall);
            else if (content is ModelFallbackContent && calls.Count > 0)
            {
                MarkServerHandledFunctionCalls(updates, calls);
                var declined = calls.ToHashSet<AIContent>();
                foreach (var update in updates)
                {
                    if (update.Contents.Any(declined.Contains))
                        update.Contents = [.. update.Contents.Where(item => !declined.Contains(item))];
                }
                calls.Clear();
            }
        }
    }

    private static void NormalizeFunctionCallArguments(IList<AIContent> contents)
    {
        foreach (var content in contents)
        {
            if (content is FunctionCallContent { Arguments: null } functionCall)
                functionCall.Arguments = new Dictionary<string, object?>();
        }
    }

    private static UsageContent? SelectContextUsage(IEnumerable<ChatResponseUpdate> updates)
    {
        UsageContent? selected = null;
        foreach (var usage in updates.SelectMany(static update => update.Contents).OfType<UsageContent>())
        {
            if (ProviderContextUsage.IsAttached(usage)
                && (selected is null || ProviderContextUsage.TryGet(usage) is not null))
                selected = usage;
        }
        return selected;
    }

    private static bool HasDeliberateProviderStop(IEnumerable<ChatResponseUpdate> updates)
    {
        var finishReason = updates.LastOrDefault(update => update.FinishReason.HasValue)?.FinishReason;
        return finishReason == ChatFinishReason.Stop || finishReason == ChatFinishReason.ContentFilter;
    }

    private static bool HasEffectiveProviderOutput(IEnumerable<ChatResponseUpdate> updates)
    {
        foreach (var update in updates)
        {
            if (update.FinishReason == ChatFinishReason.Length)
                return true;

            foreach (var content in update.Contents)
            {
                if (IsEffectiveProviderOutput(content))
                    return true;
            }
        }

        return false;
    }

    private static bool IsEffectiveProviderOutput(AIContent content) =>
        content switch
        {
            UsageContent => false,
            ErrorContent => false,
            TextContent text => !string.IsNullOrEmpty(text.Text),
            TextReasoningContent reasoning => ReasoningContentHelper.TryGetText(reasoning, out _),
            ToolCallArgumentsDeltaContent delta => !string.IsNullOrEmpty(delta.ArgumentsDelta)
                || !string.IsNullOrWhiteSpace(delta.ToolName)
                || !string.IsNullOrWhiteSpace(delta.CallId),
            FunctionCallContent { InformationalOnly: false } => true,
            FunctionCallContent => false,
            _ => true
        };

    private static string? CollectErrorContentText(IEnumerable<ChatResponseUpdate> updates)
    {
        List<string>? values = null;
        foreach (var update in updates)
        {
            foreach (var content in update.Contents)
            {
                if (content is not ErrorContent error)
                    continue;

                values ??= [];
                Add(error.ErrorCode);
                Add(error.Message);
                Add(error.Details?.ToString());
            }
        }

        return values is { Count: > 0 } ? string.Join(" ", values) : null;

        void Add(string? value)
        {
            if (!string.IsNullOrWhiteSpace(value))
                values!.Add(value.Trim());
        }
    }

    private static InvalidOperationException CreateEmptyProviderResponseFailure(
        string fallbackMessage,
        string? providerErrorText)
    {
        var message = string.IsNullOrWhiteSpace(providerErrorText)
            ? fallbackMessage
            : fallbackMessage + " Provider error: " + providerErrorText;
        return CompactionErrors.IsPromptTooLongMessage(providerErrorText)
            ? new InvalidOperationException(message)
            : new EmptyProviderResponseException(message);
    }
}
