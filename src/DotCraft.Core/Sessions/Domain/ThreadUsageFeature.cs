using DotCraft.Dreams;

namespace DotCraft.Sessions;

/// <summary>The kind of thread a Turn's usage counts toward.</summary>
internal static class ThreadUsageFeature
{
    public const string Chat = "chat";
    public const string AgentCreatedChat = "agentCreatedChat";
    public const string SubAgent = "subagent";
    public const string SideChat = "sideChat";
    public const string PromptSuggestion = "promptSuggestion";
    public const string MemoryExtraction = "memoryExtraction";
    public const string Dreams = "dreams";
    public const string CommitMessage = "commitMessage";
    public const string AgentBuilder = "agentBuilder";
    public const string Automation = "automation";

    private const string AutomationsChannelName = "automations";

    public static string Of(SessionThread thread)
    {
        if (thread.Source.Kind == ThreadSourceKinds.SubAgent)
            return SubAgent;

        switch (CacheSharingFork.PurposeOf(thread))
        {
            case ThreadForkPurpose.SideChat:
                return SideChat;
            case ThreadForkPurpose.PromptSuggestion:
                return PromptSuggestion;
            case ThreadForkPurpose.MemoryExtraction:
                return MemoryExtraction;
        }

        thread.Metadata.TryGetValue(ThreadVisibility.InternalMetadataKey, out var internalKind);
        if (internalKind == DreamsConstants.InternalMetadataValue || IsChannel(thread, DreamsConstants.ChannelName))
            return Dreams;
        if (internalKind == CommitMessageSuggestConstants.InternalMetadataValue || IsChannel(thread, CommitMessageSuggestConstants.ChannelName))
            return CommitMessage;
        if (internalKind == ThreadVisibility.AgentBuilderInternalValue || !string.IsNullOrWhiteSpace(thread.Configuration?.AgentBuilderTargetId))
            return AgentBuilder;
        if (!string.IsNullOrWhiteSpace(thread.Source.SpawnedFromThreadId))
            return AgentCreatedChat;
        return IsChannel(thread, AutomationsChannelName) ? Automation : Chat;
    }

    /// <summary>The trigger for a Turn whose prompt a DotCraft helper wrote, null in threads a person writes in.</summary>
    public static string? GeneratedPromptTrigger(SessionThread thread)
    {
        var feature = Of(thread);
        return feature is PromptSuggestion or MemoryExtraction or Dreams or CommitMessage ? feature : null;
    }

    private static bool IsChannel(SessionThread thread, string channel) =>
        string.Equals(thread.OriginChannel, channel, StringComparison.OrdinalIgnoreCase);
}
