using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Tools;
using DotCraft.Sessions;
using DotCraft.Context.WorldState;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal static class CompactionHistoryPreparation
{
    internal static IReadOnlyList<ChatMessage> Conversation(IReadOnlyList<ChatMessage> history) =>
        history.Where(static message => !IsContext(message)).ToArray();

    internal static bool IsContext(ChatMessage message) =>
        AgentInstructionsHistory.IsInstructions(message)
        || WorldStateComposer.SectionIdFromItemKind(ThreadContextItems.GetKind(message)) != null
        || ThreadContextItems.IsKind(message, ThreadContextItems.SubAgentRoleKind)
        || ThreadContextItems.IsKind(message, InvokedSkillsReminder.Kind)
        || TaskListReminders.IsItem(message);

    internal static IReadOnlyList<ChatMessage> Replacement(
        IReadOnlyList<ChatMessage> tail, IProviderHistoryRewritePolicy? policy)
    {
        var messages = ImageContentSanitizingChatClient.ReplaceToolImagesWithDescriptions(Conversation(tail));
        return policy?.PrepareForNewPrefix(messages) ?? messages;
    }

    internal static IReadOnlyList<ChatMessage> Fallback(IReadOnlyList<ChatMessage> history, IChatClient client)
    {
        var searchCalls = new HashSet<string>(StringComparer.Ordinal);
        var messages = Conversation(history).Select(message => PrepareFallbackMessage(message, searchCalls)).ToArray();
        var sanitized = ImageContentSanitizingChatClient.ReplaceToolImagesWithDescriptions(messages);
        return client.GetService<IProviderHistoryRewritePolicy>()?.PrepareForNewPrefix(sanitized) ?? sanitized;
    }

    private static ChatMessage PrepareFallbackMessage(ChatMessage message, HashSet<string> searchCalls)
    {
        List<AIContent>? contents = null;
        for (var i = 0; i < message.Contents.Count; i++)
        {
            var content = message.Contents[i];
            if (content is FunctionCallContent { Name: NativeToolSearchTool.ToolName } search)
                searchCalls.Add(search.CallId);

            AIContent replacement;
            if (content is FunctionResultContent result)
            {
                object value;
                if (result.Result is NativeToolSearchOutput || (searchCalls.Contains(result.CallId)
                    && result.Result is JsonElement { ValueKind: JsonValueKind.Object } json
                    && json.TryGetProperty("tools", out var tools) && tools.ValueKind == JsonValueKind.Array))
                    value = new NativeToolSearchOutput([]);
                else if (result.Result is IEnumerable<AIContent> items && items.Any(item => item is DeferredToolReferenceContent))
                    value = items.Select(item => item is DeferredToolReferenceContent reference
                        ? new TextContent(reference.ToolName) : item).ToArray();
                else
                    continue;

                replacement = new FunctionResultContent(result.CallId, value)
                {
                    Exception = result.Exception,
                    AdditionalProperties = result.AdditionalProperties
                };
            }
            else if (IsBinary(content))
                replacement = new TextContent("[Large binary content omitted during context compaction.]");
            else
                continue;

            contents ??= [.. message.Contents];
            contents[i] = replacement;
        }

        if (contents is null)
            return message;
        var rewritten = message.Clone();
        rewritten.Contents = contents;
        rewritten.RawRepresentation = null;
        return rewritten;
    }

    private static bool IsBinary(AIContent content)
    {
        var mediaType = content switch { DataContent data => data.MediaType, UriContent uri => uri.MediaType, _ => null };
        return mediaType is not null && (mediaType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)
            || mediaType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase)
            || mediaType.StartsWith("video/", StringComparison.OrdinalIgnoreCase)
            || mediaType.Equals("application/pdf", StringComparison.OrdinalIgnoreCase)
            || mediaType.Equals("application/octet-stream", StringComparison.OrdinalIgnoreCase));
    }

    internal static int OriginalBoundary(IReadOnlyList<ChatMessage> history, int conversationBoundary)
    {
        var count = 0;
        for (var i = 0; i < history.Count; i++)
        {
            if (IsContext(history[i]))
                continue;
            if (count++ == conversationBoundary)
                return i;
        }
        return history.Count;
    }

    internal static string? SnapshotFailure(
        PromptRequestSnapshot? snapshot, IReadOnlyList<ChatMessage> history, bool runnerAvailable)
    {
        if (snapshot is null)
            return "snapshot_absent";
        if (!runnerAvailable)
            return "snapshot_runner_unavailable";
        if (snapshot.Messages.Count > history.Count)
            return "snapshot_longer_than_history";
        if (snapshot.MessageFingerprint == MessageTokenEstimator.ComputePrefixFingerprint(history, snapshot.Messages.Count))
            return null;

        for (var i = 0; i < snapshot.Messages.Count; i++)
        {
            if (MessageTokenEstimator.ComputePrefixFingerprint([snapshot.Messages[i]], 1)
                != MessageTokenEstimator.ComputePrefixFingerprint([history[i]], 1))
                return $"history_prefix_mismatch:{i}";
        }
        return "snapshot_fingerprint_mismatch";
    }
}
