using DotCraft.Configuration;

namespace DotCraft.Sessions;

internal static class ThreadConfigurationCloner
{
    internal static ThreadConfiguration Clone(ThreadConfiguration source) => new()
    {
        AgentProfileId = source.AgentProfileId,
        MemoryScope = source.MemoryScope,
        MemoryStores = source.MemoryStores == null ? null : [.. source.MemoryStores],
        SharedMemory = source.SharedMemory,
        MemoryEnabled = source.MemoryEnabled,
        MemoryPersonal = source.MemoryPersonal,
        AgentProfileSource = source.AgentProfileSource,
        AgentProfileFingerprint = source.AgentProfileFingerprint,
        AgentBuilderTargetId = source.AgentBuilderTargetId,
        AgentBuilderTargetSource = source.AgentBuilderTargetSource,
        McpServers = source.McpServers == null ? null : [.. source.McpServers],
        Mode = source.Mode,
        Extensions = source.Extensions == null ? null : [.. source.Extensions],
        CustomTools = source.CustomTools == null ? null : [.. source.CustomTools],
        ProviderId = source.ProviderId,
        Model = source.Model,
        SubAgentModelCatalogSnapshot = source.SubAgentModelCatalogSnapshot == null
            ? null
            : SubAgentModelCatalogSnapshots.Clone(source.SubAgentModelCatalogSnapshot),
        Reasoning = CloneNullableReasoningConfig(source.Reasoning),
        Speed = source.Speed,
        Goals = source.Goals,
        WorkspaceOverride = source.WorkspaceOverride,
        Cwd = source.Cwd,
        RuntimeWorkspaceRoots = source.RuntimeWorkspaceRoots == null ? null : [.. source.RuntimeWorkspaceRoots],
        ExecutionWorkspaceOverride = source.ExecutionWorkspaceOverride,
        ToolProfile = source.ToolProfile,
        UseToolProfileOnly = source.UseToolProfileOnly,
        AgentInstructions = source.AgentInstructions,
        ToolAllowList = source.ToolAllowList == null ? null : [.. source.ToolAllowList],
        CodeModeExcludedNamespaces = source.CodeModeExcludedNamespaces == null ? null : [.. source.CodeModeExcludedNamespaces],
        ToolDenyList = source.ToolDenyList == null ? null : [.. source.ToolDenyList],
        ToolPolicy = CloneToolPolicy(source.ToolPolicy),
        McpPolicy = CloneMcpPolicy(source.McpPolicy),
        PluginPolicy = ClonePluginPolicy(source.PluginPolicy),
        SkillsPolicy = CloneSkillsPolicy(source.SkillsPolicy),
        AgentControlToolAccess = source.AgentControlToolAccess,
        AllowedAgentControlTools = source.AllowedAgentControlTools == null ? null : [.. source.AllowedAgentControlTools],
        RoleInstructions = source.RoleInstructions,
        SubAgentRoleInstructions = source.SubAgentRoleInstructions,
        DeveloperInstructions = source.DeveloperInstructions,
        OverrideBasePrompt = source.OverrideBasePrompt,
        ApprovalPolicy = source.ApprovalPolicy,
        AutomationTaskDirectory = source.AutomationTaskDirectory,
        RequireApprovalOutsideWorkspace = source.RequireApprovalOutsideWorkspace,
        AutoCompactWindow = source.AutoCompactWindow
    };

    internal static AppConfig.ReasoningConfig CloneReasoningConfig(AppConfig.ReasoningConfig source) => new()
    {
        Enabled = source.Enabled,
        Effort = source.Effort,
        Output = source.Output
    };

    private static ThreadToolPolicy? CloneToolPolicy(ThreadToolPolicy? source) =>
        source == null
            ? null
            : new ThreadToolPolicy
            {
                Allow = source.Allow == null ? null : [.. source.Allow],
                Deny = source.Deny == null ? null : [.. source.Deny],
                AgentControl = source.AgentControl,
                AllowedAgentControlTools = source.AllowedAgentControlTools == null ? null : [.. source.AllowedAgentControlTools]
            };

    private static ThreadMcpPolicy? CloneMcpPolicy(ThreadMcpPolicy? source) =>
        source == null
            ? null
            : new ThreadMcpPolicy
            {
                Servers = source.Servers == null ? null : [.. source.Servers],
                Tools = CloneNamePolicy(source.Tools)
            };

    private static ThreadPluginPolicy? ClonePluginPolicy(ThreadPluginPolicy? source) =>
        source == null
            ? null
            : new ThreadPluginPolicy
            {
                Allow = source.Allow == null ? null : [.. source.Allow],
                Deny = source.Deny == null ? null : [.. source.Deny]
            };

    private static ThreadSkillsPolicy? CloneSkillsPolicy(ThreadSkillsPolicy? source) =>
        source == null
            ? null
            : new ThreadSkillsPolicy
            {
                Allow = source.Allow == null ? null : [.. source.Allow],
                Deny = source.Deny == null ? null : [.. source.Deny]
            };

    private static ThreadNamePolicy? CloneNamePolicy(ThreadNamePolicy? source) =>
        source == null
            ? null
            : new ThreadNamePolicy
            {
                Allow = source.Allow == null ? null : [.. source.Allow],
                Deny = source.Deny == null ? null : [.. source.Deny]
            };

    internal static AppConfig.ReasoningConfig? CloneNullableReasoningConfig(AppConfig.ReasoningConfig? source) =>
        source == null ? null : CloneReasoningConfig(source);
}
