using DotCraft.Contributions;
using Microsoft.Extensions.DependencyInjection;

namespace DotCraft.Context;

/// <summary>Registers DotCraft's own system prompt segments as ordinary built-in contributions.</summary>
public static class SystemPromptSectionCatalog
{
    private static readonly Lazy<IContributionView> LazyDefaultView = new(CreateDefaultView, isThreadSafe: true);

    /// <summary>Gets the immutable process-wide view containing only the built-in sections.</summary>
    public static IContributionView DefaultView => LazyDefaultView.Value;

    /// <summary>Registers every built-in system prompt section into a registry.</summary>
    /// <param name="registrar">Optional origin-scoped owner for the handles; when omitted the sections are attributed to <see cref="ContributionOrigin.Builtin"/> and live for the registry's lifetime.</param>
    /// <returns>The handles in prompt order.</returns>
    public static IReadOnlyList<IContributionHandle> RegisterBuiltIns(
        IContributionRegistry registry,
        IContributionRegistrar? registrar = null)
    {
        ArgumentNullException.ThrowIfNull(registry);
        using var batch = registry.BeginBatch();
        var handles = new List<IContributionHandle>(Definitions.Count);
        foreach (var (name, order, content) in Definitions)
        {
            var options = new ContributionOptions(Order: order) { TargetName = name };
            var section = new BuiltInPromptSection(name, content);
            handles.Add(registrar is null
                ? registry.Add<ISystemPromptSection>(section, options)
                : registrar.Add<ISystemPromptSection>(section, options));
        }

        return handles;
    }

    /// <summary>Registers the host's <see cref="SystemPromptSectionReplacement"/> services, each in the slot of the built-in section it names.</summary>
    /// <exception cref="ArgumentException">A replacement names no built-in section.</exception>
    public static IReadOnlyList<IContributionHandle> RegisterReplacements(
        IContributionRegistry registry,
        IServiceProvider services,
        IContributionRegistrar? registrar = null)
    {
        ArgumentNullException.ThrowIfNull(registry);
        ArgumentNullException.ThrowIfNull(services);
        var replacements = services.GetServices<SystemPromptSectionReplacement>()
            .Select(replacement => (replacement.Section, Options: new ContributionOptions(
                Order: OrderOf(replacement.Target),
                ReplaceTarget: replacement.Target) { OwnsContribution = false }))
            .ToArray();
        using var batch = registry.BeginBatch();
        return replacements
            .Select(replacement => registrar is null
                ? registry.Add(replacement.Section, replacement.Options)
                : registrar.Add(replacement.Section, replacement.Options))
            .ToArray();
    }

    private static int OrderOf(string target) =>
        Definitions.FirstOrDefault(definition => definition.Name == target) is { Name: not null } definition
            ? definition.Order
            : throw new ArgumentException($"'{target}' is not a built-in system prompt section.", nameof(target));

    /// <summary>The built-in sections in prompt order, with their Tier-B target names.</summary>
    private static IReadOnlyList<(string Name, int Order, Func<SystemPromptSectionContext, string?> Content)>
        Definitions { get; } =
    [
        (SystemPromptSectionNames.Identity, 100, IdentityPromptSection.Build),
        (SystemPromptSectionNames.BackgroundTasks, 250, BackgroundTaskPromptSection.Build),
        (SystemPromptSectionNames.SubAgentLifecycle, 300, SubAgentPromptSections.Lifecycle),
        (SystemPromptSectionNames.AgentMessageBoard, 310, SubAgentPromptSections.MessageBoard),
        (SystemPromptSectionNames.ProjectInstructions, 350, static _ => GuidancePromptSections.ProjectInstructions),
        (SystemPromptSectionNames.Harness, 380, static _ => GuidancePromptSections.Harness),
        (SystemPromptSectionNames.WorkingStyle, 400, static _ => GuidancePromptSections.WorkingStyle),
        (SystemPromptSectionNames.FinishingWork, 410, static _ => GuidancePromptSections.FinishingWork),
        (SystemPromptSectionNames.ChannelReplies, 450, ChannelReplyPromptSection.Build),
        (SystemPromptSectionNames.ResponseStyle, 500, static _ => GuidancePromptSections.ResponseStyle),
        (SystemPromptSectionNames.EditingWorkflow, 600, static _ => GuidancePromptSections.EditingWorkflow),
        (SystemPromptSectionNames.FileReferences, 700, static _ => GuidancePromptSections.FileReferences),
        (SystemPromptSectionNames.ModeProtocol, 800, static _ => GuidancePromptSections.ModeProtocol),
        (SystemPromptSectionNames.RequestUserInput, 900, static context =>
            context.IsToolAvailable("RequestUserInput") ? GuidancePromptSections.RequestUserInput : null),
        (SystemPromptSectionNames.UserCoordination, 950, GuidancePromptSections.UserCoordination),
        (SystemPromptSectionNames.BootstrapFiles, 1000, WorkspaceContextPromptSections.Bootstrap),
        (SystemPromptSectionNames.Memory, 1100, WorkspaceContextPromptSections.Memory),
        (SystemPromptSectionNames.ActiveSkills, 1300, SkillPromptSections.ActiveSkills),
        (SystemPromptSectionNames.SkillsSummary, 1400, SkillPromptSections.SkillsSummary),
        (SystemPromptSectionNames.ContextManagement, 1500, GuidancePromptSections.ContextManagement),
        (SystemPromptSectionNames.ChatContext, 1600, ProviderPromptSections.ChatContext),
        (SystemPromptSectionNames.ThreadContext, 1700, ProviderPromptSections.ThreadContext),
        (SystemPromptSectionNames.DeferredTools, 1800, ProviderPromptSections.DeferredTools)
    ];

    private static IContributionView CreateDefaultView()
    {
        var registry = new ContributionRegistry();
        RegisterBuiltIns(registry);
        return registry;
    }
}
