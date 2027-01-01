using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Skills;
using DotCraft.Tools;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using ModelPreference = DotCraft.Configuration.ModelPreference;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private ChatClientAgent GetThreadAgentOrDefault(string threadId) =>
        _runtimeRegistry.TryGetRuntime(threadId, out var runtime) && runtime.Agent != null
            ? runtime.Agent
            : DefaultAgent;

    private bool HasThreadAgent(string threadId) =>
        _runtimeRegistry.TryGetRuntime(threadId, out var runtime) && runtime.Agent != null;

    private void SetThreadAgent(string threadId, (ChatClientAgent Agent, (bool Lite, bool FreeformTools)? ResponsesDialect) built)
    {
        if (_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
        {
            runtime.Agent = built.Agent;
            runtime.AgentResponsesDialect = built.ResponsesDialect;
        }
    }

    private void ClearThreadAgentCaches(string threadId)
    {
        if (!_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
            return;

        runtime.Agent = null;
        runtime.ModeManager = null;
        runtime.MarkToolSnapshotDirty();
    }

    private void ClearAllThreadAgentCaches()
    {
        foreach (var runtime in _runtimeRegistry.Values)
        {
            runtime.Agent = null;
            runtime.MarkToolSnapshotDirty();
        }
    }

    private ThreadConfiguration CaptureThreadConfigurationForNewThread(ThreadConfiguration? source)
    {
        var captured = source == null
            ? new ThreadConfiguration()
            : ThreadConfigurationCloner.Clone(source);
        var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        ModelPreference preference;

        if (string.IsNullOrWhiteSpace(captured.Model))
        {
            var runtime = agentFactory.RuntimeContext.ChatClientRegistry
                .ResolveMainRuntime(currentConfig, captured.ProviderId);
            captured.ProviderId = runtime.ProviderId;
            captured.Model = runtime.Model;
            preference = ModelProviderResolver.ResolveMainPreference(currentConfig, runtime.ProviderId);
        }
        else
        {
            var runtime = agentFactory.RuntimeContext.ChatClientRegistry
                .ResolveMainRuntime(currentConfig, captured.ProviderId, captured.Model);
            captured.ProviderId = runtime.ProviderId;
            captured.Model = captured.Model.Trim();
            preference = ModelPreferenceRules.Find(currentConfig.ProviderPreferences, runtime.ProviderId)
                         ?? ModelPreferenceRules.CreateDefault(currentConfig, runtime.ProviderId, captured.Model);
            preference.Model = captured.Model;
            preference = ModelPreferenceRules.Normalize(currentConfig, runtime.ProviderId, preference);
        }

        MemoryScopes.ValidateBindings(captured, agentFactory.RuntimeContext.UserDataPath);
        ThreadAutoCompactWindow.Validate(captured.AutoCompactWindow);
        captured.MemoryEnabled ??= currentConfig.Memory.Enabled;
        captured.MemoryPersonal ??= currentConfig.Memory.Personal;
        captured.Reasoning ??= ThreadConfigurationCloner.CloneReasoningConfig(preference.Reasoning);
        captured.Speed ??= preference.Speed;

        var normalized = ModelPreferenceRules.Normalize(
            currentConfig,
            captured.ProviderId,
            new ModelPreference
            {
                Model = captured.Model,
                Reasoning = ThreadConfigurationCloner.CloneReasoningConfig(captured.Reasoning),
                Speed = captured.Speed.Value,
            });
        captured.Model = normalized.Model;
        captured.Reasoning = ThreadConfigurationCloner.CloneReasoningConfig(normalized.Reasoning);
        captured.Speed = normalized.Speed;

        return captured;
    }

    private async Task EnsurePerThreadAgentIfMissingAsync(
        string threadId,
        SessionThread thread,
        CancellationToken ct,
        EffectiveModelRuntime? modelRuntime = null,
        bool allowOnlineModelCatalogFetch = true)
    {
        if (thread.Composition?.InheritTools != false && _runtimeRegistry.TryGetRuntime(threadId, out var mcpRuntime))
            await mcpRuntime.McpRefresh.WaitAsync(ct).ConfigureAwait(false);
        var cacheThreadAgent = _forcePerThreadAgents || RequiresPerThreadAgent(thread, modelRuntime is not null)
            || (modelRuntime is not null && HasThreadAgent(threadId));
        if (!cacheThreadAgent
            && _runtimeRegistry.TryGetRuntime(threadId, out var existingRuntime)
            && existingRuntime.LatestToolSnapshot != null
            && !existingRuntime.ToolSnapshotDirty
            && (!allowOnlineModelCatalogFetch || !existingRuntime.SubAgentModelCatalogPendingRefresh))
        {
            return;
        }

        using (await AcquireThreadAgentLockAsync(threadId, ct))
        {
            if (cacheThreadAgent)
            {
                var snapshotMissing = !_runtimeRegistry.TryGetRuntime(threadId, out var cachedRuntime)
                                      || cachedRuntime.LatestToolSnapshot == null
                                      || cachedRuntime.ToolSnapshotDirty
                                      || (allowOnlineModelCatalogFetch && cachedRuntime.SubAgentModelCatalogPendingRefresh);
                var dialectChanged = modelRuntime is { } model
                    && (cachedRuntime?.AgentResponsesDialect is not { } dialect
                        || dialect != (model.UseResponsesLite, model.SupportsFreeformTools));
                if (!HasThreadAgent(threadId) || snapshotMissing || dialectChanged || thread.Composition?.BuiltInTools is { Count: > 0 })
                    SetThreadAgent(threadId, await BuildAgentForThreadAsync(thread, ct, modelRuntime, allowOnlineModelCatalogFetch));
                return;
            }

            if (!_runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                || runtime.LatestToolSnapshot == null
                || runtime.ToolSnapshotDirty
                || (allowOnlineModelCatalogFetch && runtime.SubAgentModelCatalogPendingRefresh))
            {
                var builtAgent = await BuildAgentForThreadAsync(thread, ct, modelRuntime, allowOnlineModelCatalogFetch);
                // Building resolves thread-specific SubAgent model choices, so re-evaluate before falling back to defaultAgent.
                if (RequiresPerThreadAgent(thread, builtAgent.ResponsesDialect is not null))
                    SetThreadAgent(threadId, builtAgent);
            }
        }
    }

    private bool RequiresPerThreadAgent(SessionThread thread, bool subscription = false)
    {
        if (thread.Composition != null
            || (subscription && !_hasExplicitDefaultAgent)
            || agentFactory.RuntimeContext.McpClientManager != null
            || agentFactory.ToolSources.Any(source => source is IThreadScopedToolSource or IThreadForkToolBindingSource)
            || pluginToolSourceProviders?.Any() == true
            || mcpToolCatalogContributors?.Any() == true
            || (_runtimeRegistry.TryGetRuntime(thread.Id, out var threadRuntime)
                && threadRuntime.GetAdditionalMcpServers().Count > 0))
        {
            return true;
        }

        var config = thread.Configuration;
        return config != null
               && (HasAgentShapingConfiguration(config)
                   || config.SubAgentModelCatalogSnapshot != null
                   || ThreadRuntimeDiffersFromCurrentDefault(config.ProviderId, config.Model)
                   || ThreadReasoningDiffersFromCurrentDefault(config.Reasoning)
                   || ThreadSpeedDiffersFromCurrentDefault(config.Speed));
    }

    private bool ThreadRuntimeDiffersFromCurrentDefault(string? providerId, string? model)
    {
        if (string.IsNullOrWhiteSpace(providerId) && string.IsNullOrWhiteSpace(model))
            return false;

        try
        {
            var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
            var currentDefault = agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(currentConfig);
            if (!string.IsNullOrWhiteSpace(providerId)
                && !string.Equals(providerId.Trim(), currentDefault.ProviderId, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            return !string.IsNullOrWhiteSpace(model)
                && !string.Equals(model.Trim(), currentDefault.Model, StringComparison.Ordinal);
        }
        catch (ArgumentException)
        {
            return true;
        }
    }

    private bool ThreadSpeedDiffersFromCurrentDefault(InferenceSpeed? speed)
    {
        if (!speed.HasValue)
            return false;
        var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        return speed.Value != (ModelPreferenceRules.Find(config.ProviderPreferences, config.ProviderId)?.Speed
            ?? InferenceSpeed.Standard);
    }

    private bool ThreadReasoningDiffersFromCurrentDefault(AppConfig.ReasoningConfig? reasoning)
    {
        if (reasoning == null)
            return false;

        var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        return reasoning.Enabled != currentConfig.Reasoning.Enabled
               || reasoning.Effort != currentConfig.Reasoning.Effort
               || reasoning.Output != currentConfig.Reasoning.Output;
    }

    private static bool HasAgentShapingConfiguration(ThreadConfiguration config)
    {
        if (!string.IsNullOrWhiteSpace(config.AgentProfileId) || !string.IsNullOrWhiteSpace(config.MemoryScope))
            return true;
        if (config.MemoryEnabled == false || config.MemoryPersonal == false || config.MemoryStores is { Count: > 0 } || config.SharedMemory is not null)
            return true;
        if (!string.IsNullOrWhiteSpace(config.AgentProfileSource))
            return true;
        if (!string.IsNullOrWhiteSpace(config.AgentProfileFingerprint))
            return true;
        if (!string.Equals(config.Mode, "agent", StringComparison.OrdinalIgnoreCase))
            return true;
        if (config.Goals == false)
            return true;
        if (config.McpServers is not null)
            return true;
        if (config.Extensions is { Length: > 0 })
            return true;
        if (config.CustomTools is { Length: > 0 })
            return true;
        if (!string.IsNullOrWhiteSpace(config.WorkspaceOverride))
            return true;
        if (!string.IsNullOrWhiteSpace(config.Cwd))
            return true;
        if (config.RuntimeWorkspaceRoots is not null)
            return true;
        if (!string.IsNullOrWhiteSpace(config.ExecutionWorkspaceOverride))
            return true;
        if (!string.IsNullOrWhiteSpace(config.ToolProfile))
            return true;
        if (config.UseToolProfileOnly)
            return true;
        if (!string.IsNullOrWhiteSpace(config.AgentInstructions))
            return true;
        if (config.ToolAllowList is { Length: > 0 })
            return true;
        if (config.CodeModeExcludedNamespaces is { Length: > 0 })
            return true;
        if (config.ToolDenyList is { Length: > 0 })
            return true;
        if (HasPolicy(config.ToolPolicy))
            return true;
        if (HasPolicy(config.McpPolicy))
            return true;
        if (HasPolicy(config.PluginPolicy))
            return true;
        if (HasPolicy(config.SkillsPolicy))
            return true;
        if (config.AgentControlToolAccess.HasValue)
            return true;
        if (config.AllowedAgentControlTools is { Length: > 0 })
            return true;
        if (config.OverrideBasePrompt)
            return true;
        if (config.ApprovalPolicy != ApprovalPolicy.Default)
            return true;
        if (!string.IsNullOrWhiteSpace(config.AutomationTaskDirectory))
            return true;
        return config.RequireApprovalOutsideWorkspace.HasValue;
    }

    private static bool HasPolicy(ThreadToolPolicy? policy) =>
        policy != null
        && (policy.Allow != null
            || policy.Deny != null
            || !string.IsNullOrWhiteSpace(policy.AgentControl)
            || policy.AllowedAgentControlTools != null);

    private static bool HasPolicy(ThreadMcpPolicy? policy) =>
        policy != null
        && (policy.Servers != null || HasPolicy(policy.Tools));

    private static bool HasPolicy(ThreadNamePolicy? policy) =>
        policy != null && (policy.Allow != null || policy.Deny != null);

    private static bool HasPolicy(ThreadPluginPolicy? policy) =>
        policy != null && (policy.Allow != null || policy.Deny != null);

    private static bool HasPolicy(ThreadSkillsPolicy? policy) =>
        policy != null
        && (policy.Allow != null || policy.Deny != null);

    private async Task<(ChatClientAgent Agent, (bool Lite, bool FreeformTools)? ResponsesDialect)> BuildAgentForThreadAsync(
        SessionThread thread,
        CancellationToken ct,
        EffectiveModelRuntime? modelRuntime = null,
        bool allowOnlineModelCatalogFetch = true)
    {
        var previousSessionKey = TracingChatClient.CurrentSessionKey;
        TracingChatClient.CurrentSessionKey = thread.Id;
        try
        {
            return await BuildAgentForThreadCoreAsync(thread, ct, modelRuntime, allowOnlineModelCatalogFetch);
        }
        finally
        {
            TracingChatClient.CurrentSessionKey = previousSessionKey;
        }
    }

    private async Task<(ChatClientAgent Agent, (bool Lite, bool FreeformTools)? ResponsesDialect)> BuildAgentForThreadCoreAsync(
        SessionThread thread,
        CancellationToken ct,
        EffectiveModelRuntime? modelRuntime,
        bool allowOnlineModelCatalogFetch)
    {
        var threadId = thread.Id;
        var threadRuntimeState = _runtimeRegistry.SetThread(thread);
        EnsureMcpRuntimeOwner(thread, threadRuntimeState);
        var composition = thread.Composition;
        var inheritPrompt = composition?.InheritPrompt != false;
        var inheritTools = composition?.InheritTools != false;
        var selectBuiltIns = composition?.RequestedToolNames != null || composition?.BuiltInTools != null;
        var hasBuiltInSelections = composition?.RequestedToolNames is { Count: > 0 } || composition?.BuiltInTools is { Count: > 0 };
        var config = thread.Configuration ?? new ThreadConfiguration();
        var mode = config.Mode.Equals("plan", StringComparison.OrdinalIgnoreCase)
            ? AgentMode.Plan
            : AgentMode.Agent;
        var mm = GetOrCreateModeManager(threadId, mode);
        var baseCtx = agentFactory.RuntimeContext;
        var currentConfig = _appConfigMonitor?.Current ?? baseCtx.Config;
        var agentControlToolAccess = ResolveAgentControlToolAccess(thread);
        var runtime = modelRuntime ?? baseCtx.ChatClientRegistry.ResolveMainRuntime(currentConfig, config.ProviderId, config.Model);
        var effectiveMainModel = runtime.Model;
        var threadChatClient = ResolveThreadChatClient(baseCtx, runtime);
        var threadBaseContext = CloneContextWithChatClient(
            baseCtx,
            currentConfig,
            threadChatClient,
            runtime.ProviderId,
            runtime.Protocol,
            effectiveMainModel,
            thread);

        AgentRuntimeContext? scopedContext = null;
        if (!string.IsNullOrEmpty(config.WorkspaceOverride))
        {
            var craftPath = Path.Combine(config.WorkspaceOverride, Path.GetFileName(DataPath));
            Directory.CreateDirectory(craftPath);

            var scopedSkills = !inheritPrompt
                ? baseCtx.SkillsLoader
                : new SkillsLoader(
                    craftPath,
                    baseCtx.SkillsLoader.UserSkillsPath,
                    baseCtx.SkillsLoader.SharedSkillsPath is null
                        ? null
                        : SkillsLoader.FindWorkspaceSharedSkillsPaths(config.WorkspaceOverride),
                    baseCtx.SkillsLoader.SharedSkillsPath);

            scopedContext = new AgentRuntimeContext(baseCtx)
            {
                Config = currentConfig,
                ChatClient = threadChatClient,
                EffectiveProviderId = runtime.ProviderId,
                EffectiveProviderProtocol = runtime.Protocol,
                EffectiveMainModel = effectiveMainModel,
                EffectiveReasoning = ThreadConfigurationCloner.CloneReasoningConfig(config.Reasoning ?? currentConfig.Reasoning),
                EffectiveSpeed = config.Speed ?? InferenceSpeed.Standard,
                WorkspacePath = config.WorkspaceOverride,
                WorkspaceRoots = [config.WorkspaceOverride],
                BotPath = craftPath,
                SkillsLoader = scopedSkills,
                PathBlacklist = new PathBlacklist([]),
                AutomationTaskDirectory = config.AutomationTaskDirectory,
                RequireApprovalOutsideWorkspace = config.RequireApprovalOutsideWorkspace,
                CurrentThreadId = thread.Id,
                CurrentThreadSource = thread.Source,
                AgentBuilderTargetId = config.AgentBuilderTargetId,
                AgentBuilderTargetSource = config.AgentBuilderTargetSource,
                CurrentOriginChannel = thread.OriginChannel,
                CurrentChannelContext = thread.ChannelContext,
                AgentControlToolAccess = agentControlToolAccess,
                AllowedAgentControlTools = ResolveAllowedAgentControlTools(config),
                ToolAllowList = ToSet(config.ToolAllowList),
                ToolDenyList = ToSet(config.ToolDenyList),
                SkillsPolicy = config.SkillsPolicy
            };
        }

        scopedContext = new AgentRuntimeContext(scopedContext ?? threadBaseContext)
        {
            ModelRuntime = runtime.IsChatGptOAuth ? runtime : null,
            MemoryStore = inheritPrompt ? ResolveMemoryStore(config) : baseCtx.MemoryStore,
            AttachedMemoryStores = inheritPrompt ? MemoryScopes.AttachedStores(config, DataPath, baseCtx.UserDataPath) : [],
            MemoryEnabled = inheritPrompt && (config.MemoryEnabled ?? true),
            MemoryPersonal = inheritPrompt && (config.MemoryPersonal ?? true)
        };

        var toolContext = CloneContextWithWorkspace(
            scopedContext,
            ThreadWorkspaceResolver.Resolve(thread));
        threadRuntimeState.SkillCatalogLoader = inheritPrompt ? toolContext.SkillsLoader : null;
        threadRuntimeState.SkillCatalog = null;

        toolContext = inheritTools
            ? await PrepareMcpToolContextAsync(thread, threadRuntimeState, config, toolContext, ct)
            : CloneContextWithMcpManager(toolContext, null);

        toolContext.DeferredToolActivationIndex = null;
        var capabilityPolicy = new ThreadCapabilityPolicyEvaluator(config, toolContext);
        toolDispatchPolicyRegistry?.Bind(thread.Id, config, toolContext, mm);
        toolContext.ToolCallPolicy = capabilityPolicy.EvaluateCall;
        toolContext.ToolInvocationPolicy = capabilityPolicy.EvaluateInvocation;

        var snapshotSources = inheritTools
            ? ResolveOrdinaryToolSources(thread, config, currentConfig, toolContext)
            : hasBuiltInSelections
                ? agentFactory.GetToolSources(thread.Id)
                : _threadToolSources.Resolve(composition!.ToolSources);

        if (inheritTools && snapshotSources.Any(static source => source is CoreToolSource))
        {
            var refreshStrategy = allowOnlineModelCatalogFetch
                ? ModelCatalogRefreshStrategy.OnlineIfUncached
                : ModelCatalogRefreshStrategy.CacheOnly;
            var (catalogSnapshot, missedCache) = await SubAgentModelCatalogSnapshots.CreateWithCacheStatusAsync(
                currentConfig,
                baseCtx.ChatClientRegistry.ProviderRegistry,
                runtime.ProviderId,
                refreshStrategy,
                ct).ConfigureAwait(false);
            if (allowOnlineModelCatalogFetch
                || !missedCache
                || config.SubAgentModelCatalogSnapshot is null
                || !string.Equals(config.SubAgentModelCatalogSnapshot.ProviderId, runtime.ProviderId, StringComparison.OrdinalIgnoreCase))
            {
                config.SubAgentModelCatalogSnapshot = catalogSnapshot;
            }
            threadRuntimeState.SubAgentModelCatalogPendingRefresh = !allowOnlineModelCatalogFetch && missedCache;
        }
        else
        {
            threadRuntimeState.SubAgentModelCatalogPendingRefresh = false;
        }

        var providerCapabilities = new List<string>();
        if (thread.Source.SubAgent is not null)
            providerCapabilities.Add("subagent-child");
        if (!string.IsNullOrWhiteSpace(config.AgentBuilderTargetId))
        {
            providerCapabilities.Add($"agent-builder-target={config.AgentBuilderTargetId}");
            providerCapabilities.Add($"agent-builder-source={config.AgentBuilderTargetSource ?? AgentProfileSources.Workspace}");
        }
        var planningContext = new ToolPlanningContext(
            thread.Id,
            turnId: null,
            toolContext.WorkspacePath,
            toolContext.BotPath,
            config.ToolProfile,
            providerCapabilities,
            _runtimeRegistry.NextToolSnapshotRevision(),
            ToolPlanningThreadClassifier.ClassifyToolSurface(thread),
            config.ProviderId,
            config.Model,
            toolContext.WorkspaceRoots,
            config.SubAgentModelCatalogSnapshot,
            config.RequireApprovalOutsideWorkspace,
            toolContext.MemoryStores,
            toolContext.ToolLocation,
            config.CodeModeExcludedNamespaces,
            threadRuntimeState.FileVersions,
            inheritTools ? thread.DynamicToolDeclarations : [])
        {
            GoalsDisabled = config.Goals == false,
            HasExactTools = !inheritTools,
            ReplacesSystemPrompt = !inheritPrompt
        };
        var mcpRevision = threadRuntimeState.McpManager?.CatalogRevision ?? 0;
        var toolSnapshot = inheritTools || hasBuiltInSelections
            ? await agentFactory.BuildToolSnapshotAsync(snapshotSources, planningContext, toolContext, ct)
            : await agentFactory.BuildToolSnapshotAsync(snapshotSources, planningContext, ct);
        capabilityPolicy.SetRuntimeManagedTools(toolSnapshot);
        RecordWithheldTools(thread.Id, capabilityPolicy, toolSnapshot);
        toolSnapshot = toolSnapshot.WithModelExposure(definition =>
            toolSnapshot.Registrations.TryGetValue(definition.Name, out var registration)
            && capabilityPolicy.AllowsRegistrationExposure(registration)
            && capabilityPolicy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(toolSnapshot, definition)));
        if (selectBuiltIns)
            toolSnapshot = SelectBuiltInTools(thread, composition!, toolSnapshot, currentConfig.EnabledTools);
        if (inheritTools && !config.UseToolProfileOnly)
        {
            foreach (var finalizer in _toolSnapshotFinalizers)
            {
                toolSnapshot = toolSnapshot.WithFinalization(
                    await finalizer.FinalizeAsync(toolSnapshot, planningContext, ct).ConfigureAwait(false));
            }
        }
        capabilityPolicy.SetRuntimeManagedTools(toolSnapshot);
        threadRuntimeState.SetLatestToolSnapshot(toolSnapshot, mcpRevision);
        threadRuntimeState.SubAgentModels = CanSpawn(toolSnapshot, capabilityPolicy)
            ? config.SubAgentModelCatalogSnapshot
            : null;
        threadRuntimeState.ToolLocation = toolContext.ToolLocation;
        EffectiveToolSnapshotChanged?.Invoke(
            this,
            new EffectiveToolSnapshotChangedEventArgs(thread.Id, toolSnapshot.Revision));
        var snapshotTools = AgentFactory.ProjectSnapshotTools(toolSnapshot);

        if (inheritTools && config.UseToolProfileOnly && snapshotTools.Count == 0)
            throw new InvalidOperationException("UseToolProfileOnly requires a registered ToolProfile with at least one tool.");

        ApplyThreadToolFilters(snapshotTools, capabilityPolicy);
        var agent = agentFactory.CreateAgentWithToolsAndSnapshot(
            snapshotTools,
            toolSnapshot,
            planningContext,
            mm,
            toolContext,
            !inheritPrompt ? composition!.SystemPrompt : config.UseToolProfileOnly ? config.AgentInstructions : null,
            appendSystemPrompt: composition?.AppendSystemPrompt);
        return (agent, runtime.IsChatGptOAuth ? (runtime.UseResponsesLite, runtime.SupportsFreeformTools) : null);
    }

    private IReadOnlyList<IToolSource> ResolveOrdinaryToolSources(
        SessionThread thread,
        ThreadConfiguration config,
        AppConfig currentConfig,
        AgentRuntimeContext toolContext)
    {
        var snapshotSources = config.UseToolProfileOnly
            ? agentFactory.GetToolSources(thread.Id)
                .Where(static source => source is UserCoordinationToolSource)
                .ToList()
            : agentFactory.GetToolSources(thread.Id).ToList();
        AddMcpToolSource(snapshotSources, toolContext, currentConfig, config.UseToolProfileOnly);
        if (!config.UseToolProfileOnly && pluginToolSourceProviders is not null)
        {
            snapshotSources.AddRange(
                pluginToolSourceProviders.SelectMany(provider => provider.CreateToolSourcesForThread(thread)));
        }
        if (!config.UseToolProfileOnly && !string.IsNullOrWhiteSpace(config.AgentBuilderTargetId))
        {
            snapshotSources.Add(new AgentProfileBuilderToolSource(
                toolContext.SkillsLoader,
                toolContext.McpClientManager,
                toolContext.BotPath,
                dotCraftPaths?.UserData.RootPath));
        }
        if (!string.IsNullOrEmpty(config.ToolProfile))
        {
            if (toolProfileRegistry == null
                || !toolProfileRegistry.TryGet(config.ToolProfile, out var profileSources)
                || profileSources == null)
            {
                throw new InvalidOperationException($"Tool profile '{config.ToolProfile}' is not registered.");
            }

            snapshotSources.AddRange(profileSources);
        }
        return snapshotSources;
    }

    private static bool CanSpawn(EffectiveToolSnapshot snapshot, ThreadCapabilityPolicyEvaluator policy) =>
        snapshot.ModelVisibleDefinitions
            .Concat(snapshot.ModelHiddenDefinitions)
            .Concat(snapshot.DeferredDefinitions.Values.SelectMany(static group => group))
            .Any(definition => string.Equals(
                snapshot.ProviderFlatNames[definition.Name],
                nameof(AgentTools.SpawnAgent),
                StringComparison.Ordinal))
        && policy.EvaluateCall(new FunctionCallContent(string.Empty, nameof(AgentTools.SpawnAgent))).Kind
            == ModeToolPolicyDecisionKind.Allow;

    private static void ApplyThreadToolFilters(List<AITool> tools, ThreadCapabilityPolicyEvaluator policy) =>
        tools.RemoveAll(tool => !policy.AllowsTool(tool));

    private void RecordWithheldTools(
        string threadId,
        ThreadCapabilityPolicyEvaluator policy,
        EffectiveToolSnapshot snapshot)
    {
        if (TraceCollector is not { } trace)
            return;

        trace.RecordToolPolicyWithheld(
            threadId,
            [.. policy.WithheldFromModel(snapshot).Select(static tool => new ToolPolicyWithheldTraceTool(
                tool.Name,
                tool.Namespace,
                tool.Source,
                tool.Reason))]);
    }

    private static bool TryResolveProviderFunctionCall(
        EffectiveToolSnapshot snapshot,
        FunctionCallContent call,
        out ToolName toolName)
    {
        if (ProviderFunctionCallMetadata.TryGetNamespace(call, out var toolNamespace))
            return snapshot.TryResolveProviderNamespacedName(toolNamespace, call.Name, out toolName);

        return snapshot.TryResolveProviderFlatName(call.Name, out toolName);
    }

    private static IChatClient ResolveThreadChatClient(AgentRuntimeContext baseContext, EffectiveModelRuntime runtime)
    {
        if (baseContext.ChatClient is { } chatClient
            && string.Equals(runtime.ProviderId, baseContext.EffectiveProviderId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(runtime.Protocol, baseContext.EffectiveProviderProtocol, StringComparison.OrdinalIgnoreCase)
            && string.Equals(runtime.Model, baseContext.EffectiveMainModel, StringComparison.Ordinal))
        {
            return chatClient;
        }

        return baseContext.ChatClientRegistry.GetChatClient(runtime);
    }

    private static AgentRuntimeContext CloneContextWithChatClient(
        AgentRuntimeContext source,
        AppConfig config,
        IChatClient chatClient,
        string effectiveProviderId,
        string effectiveProviderProtocol,
        string effectiveMainModel,
        SessionThread? thread = null)
    {
        var cloned = new AgentRuntimeContext(source)
        {
            Config = config,
            ChatClient = chatClient,
            EffectiveProviderId = effectiveProviderId,
            EffectiveProviderProtocol = effectiveProviderProtocol,
            EffectiveMainModel = effectiveMainModel,
            EffectiveReasoning = ThreadConfigurationCloner.CloneReasoningConfig(thread?.Configuration?.Reasoning ?? config.Reasoning),
            EffectiveSpeed = thread?.Configuration?.Speed ?? InferenceSpeed.Standard,
            CurrentThreadId = thread?.Id ?? source.CurrentThreadId,
            CurrentThreadSource = thread?.Source ?? source.CurrentThreadSource,
            AgentBuilderTargetId = thread?.Configuration?.AgentBuilderTargetId ?? source.AgentBuilderTargetId,
            AgentBuilderTargetSource = thread?.Configuration?.AgentBuilderTargetSource ?? source.AgentBuilderTargetSource,
            CurrentOriginChannel = thread?.OriginChannel ?? source.CurrentOriginChannel,
            CurrentChannelContext = thread?.ChannelContext ?? source.CurrentChannelContext,
            AgentControlToolAccess = thread == null
                ? source.AgentControlToolAccess
                : ResolveAgentControlToolAccess(thread),
            AllowedAgentControlTools = thread == null ? source.AllowedAgentControlTools : ResolveAllowedAgentControlTools(thread.Configuration),
            ToolAllowList = thread == null ? source.ToolAllowList : ToSet(thread.Configuration?.ToolAllowList),
            ToolDenyList = thread == null ? source.ToolDenyList : ToSet(thread.Configuration?.ToolDenyList),
            SkillsPolicy = thread == null ? source.SkillsPolicy : thread.Configuration?.SkillsPolicy
        };
        return cloned;
    }

    private static AgentRuntimeContext CloneContextWithWorkspace(
        AgentRuntimeContext source,
        ThreadWorkspaceContext workspace) =>
        new(source)
        {
            EffectiveReasoning = ThreadConfigurationCloner.CloneReasoningConfig(source.EffectiveReasoning),
            WorkspacePath = workspace.Cwd,
            WorkspaceRoots = workspace.RuntimeWorkspaceRoots,
            ToolLocation = new ToolLocation(workspace),
            AgentFileSystem = new HostAgentFileSystem(workspace.Cwd)
        };

    private static AgentRuntimeContext CloneContextWithMcpManager(
        AgentRuntimeContext source,
        McpClientManager? mcpClientManager) =>
        new(source)
        {
            EffectiveReasoning = ThreadConfigurationCloner.CloneReasoningConfig(source.EffectiveReasoning),
            McpClientManager = mcpClientManager,
            // Rebuilt per turn by the deferred-loading planner; never carried across an MCP rebind.
            DeferredToolActivationIndex = null
        };

    private static IReadOnlySet<string>? ToSet(IEnumerable<string>? values)
    {
        if (values == null)
            return null;

        var set = values
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .ToHashSet(StringComparer.Ordinal);
        return set.Count == 0 ? null : set;
    }

    private static IReadOnlySet<string>? ResolveAllowedAgentControlTools(ThreadConfiguration? config)
    {
        if (config == null)
            return null;

        var legacyRequiresAllowList = config.AgentControlToolAccess == AgentControlToolAccess.AllowList;
        var structuredRequiresAllowList =
            ParseAgentControlToolAccess(config.ToolPolicy?.AgentControl) == AgentControlToolAccess.AllowList;
        if (!legacyRequiresAllowList && !structuredRequiresAllowList)
            return null;

        HashSet<string>? result = null;
        if (legacyRequiresAllowList)
            result = ToSetPreserveEmpty(config.AllowedAgentControlTools);

        if (structuredRequiresAllowList)
        {
            var structured = ToSetPreserveEmpty(config.ToolPolicy?.AllowedAgentControlTools);
            result = result == null
                ? structured
                : Intersect(result, structured);
        }

        return result ?? new HashSet<string>(StringComparer.Ordinal);
    }

    private static HashSet<string> ToSetPreserveEmpty(IEnumerable<string>? values)
    {
        if (values == null)
            return new HashSet<string>(StringComparer.Ordinal);

        return values
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .ToHashSet(StringComparer.Ordinal);
    }

    private static HashSet<string> Intersect(IReadOnlySet<string> left, IReadOnlySet<string> right)
    {
        var result = new HashSet<string>(left, StringComparer.Ordinal);
        result.IntersectWith(right);
        return result;
    }
}
