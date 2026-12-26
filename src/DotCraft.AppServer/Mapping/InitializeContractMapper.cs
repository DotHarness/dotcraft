using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Plugins;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal static class InitializeContractMapper
{
    public static ClientConnectionInfo ToConnectionInfo(Contract.ClientInfo value) => new()
    {
        Name = value.Name,
        Title = value.Title,
        Version = value.Version
    };

    public static ClientConnectionCapabilities? ToConnectionCapabilities(Contract.ClientCapabilities? value)
    {
        if (value is null)
            return null;

        return new ClientConnectionCapabilities
        {
            ApprovalSupport = value.ApprovalSupport,
            RequestUserInputSupport = value.RequestUserInputSupport,
            StreamingSupport = value.StreamingSupport,
            CommandExecutionStreaming = value.CommandExecutionStreaming,
            ToolExecutionLifecycle = value.ToolExecutionLifecycle,
            BackgroundTerminals = value.BackgroundTerminals,
            OptOutNotificationMethods = value.OptOutNotificationMethods?.ToList(),
            ConfigChange = value.ConfigChange,
            InteractiveToolUi = value.InteractiveToolUi,
            McpApps = value.McpApps,
            Visualizations = value.Visualizations,
            GenerativeUi = value.GenerativeUi,
            McpElicitation = value.McpElicitation,
            RemoteHost = value.RemoteHost,
            ChannelAdapter = ToChannelAdapter(value.ChannelAdapter),
            AcpExtensions = ToAcp(value.AcpExtensions)
        };
    }

    public static Contract.ServerCapabilities ToContract(ServerCapabilitySnapshot value, bool canSetThreadComposition) => new()
    {
        ThreadManagement = value.ThreadManagement,
        ThreadComposition = canSetThreadComposition,
        ThreadGoals = value.ThreadGoals,
        ThreadFork = value.ThreadFork,
        SideChat = value.SideChat,
        GitWorktrees = value.GitWorktrees,
        ManualCompaction = value.ManualCompaction,
        DynamicToolRebind = value.DynamicToolRebind,
        RuntimeAdditionalContext = value.RuntimeAdditionalContext,
        ThreadMaintenanceInterrupt = value.ThreadMaintenanceInterrupt,
        ApprovalFlow = value.ApprovalFlow,
        RequestUserInput = value.RequestUserInput,
        ModeSwitch = value.ModeSwitch,
        ConfigOverride = value.ConfigOverride,
        BackgroundTerminals = value.BackgroundTerminals,
        SkillsManagement = value.SkillsManagement,
        PluginManagement = value.PluginManagement,
        DesktopPluginArtifacts = value.DesktopPluginArtifacts,
        PluginConfiguration = value.PluginConfiguration,
        PluginMarketplaces = value.PluginMarketplaces,
        CommandManagement = value.CommandManagement,
        Automations = value.Automations,
        ChannelStatus = value.ChannelStatus,
        ModelCatalogManagement = value.ModelCatalogManagement,
        ProviderManagement = value.ProviderManagement,
        WorkspaceConfigManagement = value.WorkspaceConfigManagement,
        SourceControlManagement = value.SourceControlManagement,
        FileSystem = value.FileSystem,
        CommandExec = value.CommandExec,
        Transcription = value.Transcription,
        MemoryManagement = value.MemoryManagement,
        Dreams = value.Dreams,
        McpManagement = value.McpManagement,
        McpRuntime = value.McpRuntime,
        McpApps = value.McpApps,
        Visualizations = value.Visualizations,
        GenerativeUi = value.GenerativeUi,
        McpElicitation = value.McpElicitation,
        McpServerOrigins = value.McpServerOrigins,
        ChannelManagement = value.ChannelManagement,
        ToolCatalog = value.ToolCatalog,
        AgentProfileManagement = value.AgentProfileManagement,
        SubAgentSessions = value.SubAgentSessions,
        BackgroundTasks = value.BackgroundTasks,
        McpStatus = value.McpStatus,
        HooksManagement = value.HooksManagement,
        UsageTelemetry = value.UsageTelemetry,
        RemoteToolHost = value.RemoteToolHost,
        Extensions = ToContractExtensions(value.Extensions)
    };

    private static Contract.ServerCapabilityExtensions? ToContractExtensions(
        IReadOnlyDictionary<string, object>? extensions)
    {
        if (extensions is null)
            return null;

        Dictionary<string, JsonElement>? extensionData = null;
        foreach (var (key, value) in extensions)
        {
            extensionData ??= new Dictionary<string, JsonElement>(StringComparer.Ordinal);
            extensionData[key] = JsonSerializer.SerializeToElement(
                value,
                Protocol.AppServerContractJson.Options);
        }

        return new Contract.ServerCapabilityExtensions
        {
            ExtensionData = extensionData
        };
    }

    private static ChannelAdapterRuntimeCapability? ToChannelAdapter(Contract.ChannelAdapterCapability? value)
    {
        if (value is null)
            return null;
        return new ChannelAdapterRuntimeCapability
        {
            ChannelName = value.ChannelName,
            DisplayName = value.DisplayName,
            DeliveryCapabilities = ToDeliveryCapabilities(value.DeliveryCapabilities),
            ChannelTools = value.ChannelTools?.Select(tool => ToChannelTool(value.ChannelName, tool)).ToArray()
        };
    }

    private static PluginFunctionDescriptor ToChannelTool(string channel, Contract.ChannelToolDescriptor value) => new()
    {
        PluginId = $"channel:{channel}",
        Namespace = "channel",
        FunctionId = value.Name,
        Name = value.Name,
        Description = value.Description,
        InputSchema = JsonNode.Parse(value.InputSchema.GetRawText()) as JsonObject,
        OutputSchema = value.OutputSchema is { } output ? JsonNode.Parse(output.GetRawText()) as JsonObject : null,
        Approval = ToToolApproval(value.Approval),
        RequiresChatContext = value.RequiresChatContext,
        DeferLoading = value.DeferLoading
    };

    internal static PluginFunctionApprovalDescriptor? ToToolApproval(Contract.ToolApprovalDescriptor? approval) =>
        approval is null ? null : new PluginFunctionApprovalDescriptor
        {
            Kind = approval.Kind,
            TargetArgument = approval.TargetArgument,
            Operation = approval.Operation,
            OperationArgument = approval.OperationArgument
        };

    private static ChannelDeliveryCapabilitySnapshot ToDeliveryCapabilities(Contract.ChannelDeliveryCapabilities value) =>
        new()
        {
            Text = new ChannelTextCapabilitySnapshot { Format = value.Text.Format },
            Targets = new ChannelTargetCapabilitySnapshot
            {
                Group = value.Targets.Group,
                Direct = value.Targets.Direct
            },
            Media = value.Media is null
                ? null
                : new ChannelMediaCapabilitySnapshot
                {
                    File = ToMediaConstraints(value.Media.File),
                    Audio = ToMediaConstraints(value.Media.Audio),
                    Image = ToMediaConstraints(value.Media.Image),
                    Video = ToMediaConstraints(value.Media.Video)
                }
        };

    private static ChannelMediaConstraintSnapshot? ToMediaConstraints(Contract.ChannelMediaConstraints? value) =>
        value is null
            ? null
            : new ChannelMediaConstraintSnapshot
            {
                MaxBytes = value.MaxBytes,
                AllowedMimeTypes = value.AllowedMimeTypes?.ToList(),
                AllowedExtensions = value.AllowedExtensions?.ToList(),
                SupportsHostPath = value.SupportsHostPath,
                SupportsUrl = value.SupportsUrl,
                SupportsBase64 = value.SupportsBase64,
                SupportsCaption = value.SupportsCaption
            };

    private static AcpClientCapability? ToAcp(Contract.AcpExtensionCapability? value) =>
        value is null
            ? null
            : new AcpClientCapability
            {
                FsReadTextFile = value.FsReadTextFile,
                FsWriteTextFile = value.FsWriteTextFile,
                TerminalCreate = value.TerminalCreate,
                Extensions = value.Extensions?.ToList()
            };
}
