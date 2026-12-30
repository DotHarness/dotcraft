using DotCraft.Contributions;

namespace DotCraft.Context;

/// <summary>Built-in sections that bridge other contribution points into the prompt.</summary>
internal static class ProviderPromptSections
{
    /// <summary>Builds the <c>chat-context</c> section from the registered chat context providers.</summary>
    internal static string? ChatContext(SystemPromptSectionContext context)
    {
        var sources = context.RequireSources();
        var providers = sources.Contributions.Resolve<IChatContextProvider>(context.ThreadId);
        if (providers.Count == 0)
            return null;

        var parts = new List<string>(providers.Count);
        foreach (var provider in providers)
        {
            var section = provider.GetSystemPromptSection();
            if (!string.IsNullOrWhiteSpace(section))
                parts.Add(section);
        }

        return SystemPromptComposition.Join(parts);
    }

    /// <summary>Builds the <c>thread-context</c> section from providers declaring <see cref="ThreadPromptPlacement.BaseInstructions"/>.</summary>
    internal static string? ThreadContext(SystemPromptSectionContext context)
    {
        var threadId = context.ThreadId;
        if (string.IsNullOrWhiteSpace(threadId))
            return null;

        var sources = context.RequireSources();
        var providers = sources.ResolveThreadPromptProviders(threadId);
        if (providers.Count == 0)
            return null;

        var promptContext = new ThreadSystemPromptContext(
            threadId.Trim(),
            sources.WorkspacePath,
            context.OriginChannel);

        var parts = new List<string>(providers.Count);
        foreach (var provider in providers)
        {
            // ThreadContextItem providers are connection-bound; they ship as appended history items so a
            // binding change cannot invalidate the cached instruction prefix.
            if (provider.Placement != ThreadPromptPlacement.BaseInstructions)
                continue;

            var section = sources.GetContextPage(
                threadId,
                provider.ContextPageKey,
                () => provider.GetSystemPromptSection(promptContext) ?? string.Empty);
            if (!string.IsNullOrWhiteSpace(section))
                parts.Add(section);
        }

        return SystemPromptComposition.Join(parts);
    }
}
