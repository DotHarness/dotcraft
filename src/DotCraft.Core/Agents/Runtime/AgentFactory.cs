using System.Collections.Concurrent;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.WorldState;
using DotCraft.Context.Compaction;
using DotCraft.Contributions;
using DotCraft.Core.Telemetry;
using DotCraft.Tracing;
using DotCraft.Hooks;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Skills;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace DotCraft.Agents;

/// <summary>
/// Factory for creating AI agents with tool aggregation from sources.
/// Tool declarations are projected from immutable effective snapshots.
/// </summary>
public sealed class AgentFactory : IAsyncDisposable
{
    private readonly AppConfig _config;
    private readonly IChatClient? _chatClientOverride;
    private readonly ConcurrentDictionary<string, TokenTracker> _tokenTrackers = new();
    private readonly ConcurrentDictionary<CompactionPipelineKey, CompactionPipeline> _compactionPipelines = new();
    private readonly TraceCollector? _traceCollector;
    private readonly HashSet<string> _globalEnabledToolNames;
    private readonly AgentRuntimeContext _runtimeContext;
    private readonly IReadOnlyList<IToolSource> _toolSources;
    private readonly IToolSource _supplementalToolSource;
    private readonly IToolSource _userCoordinationToolSource;
    private readonly IToolSource? _remoteToolHostControlSource;
    private readonly IRemoteToolHostClient? _remoteToolHostClient;
    private readonly ChatClientRegistry _chatClientRegistry;
    private readonly IChatClient? _compactionChatClientOverride;
    private CompactionPipeline? _defaultCompactionPipeline;
    private static readonly ConcurrentDictionary<MethodInfo, bool> StreamArgumentsOptOutCache = new();
    private readonly PlanStore? _planStore;
    private readonly Action<string, StructuredPlan>? _onPlanUpdated;
    private readonly HookRunner? _hookRunner;
    private readonly IToolDispatcher _toolDispatcher;
    private readonly ILoggerFactory _loggerFactory;
    private readonly ILogger<AgentFactory> _logger;

    /// <summary>
    /// Creates a new AgentFactory with tool sources.
    /// </summary>
    public AgentFactory(
        string dotcraftPath,
        string workspacePath,
        AppConfig config,
        MemoryStore memoryStore,
        SkillsLoader skillsLoader,
        IApprovalService approvalService,
        PathBlacklist? blacklist,
        AgentRuntimeContext? runtimeContext = null,
        TraceCollector? traceCollector = null,
        PlanStore? planStore = null,
        Action<string, StructuredPlan>? onPlanUpdated = null,
        HookRunner? hookRunner = null,
        ChatClientRegistry? chatClientRegistry = null,
        IChatClient? chatClient = null,
        IChatClient? compactionChatClient = null,
        IContextPageManager? contextPageManager = null,
        IToolDispatcher? toolDispatcher = null,
        IEnumerable<IToolSource>? toolSources = null,
        ILoggerFactory? loggerFactory = null,
        IRemoteToolHostClient? remoteToolHostClient = null)
    {
        _config = config;
        _traceCollector = traceCollector;
        _planStore = planStore;
        _onPlanUpdated = onPlanUpdated;
        _hookRunner = hookRunner;
        _compactionChatClientOverride = compactionChatClient;
        _chatClientOverride = chatClient;
        _toolDispatcher = toolDispatcher ?? new ToolDispatcher();
        _remoteToolHostClient = remoteToolHostClient;
        _loggerFactory = loggerFactory ?? NullLoggerFactory.Instance;
        _logger = _loggerFactory.CreateLogger<AgentFactory>();
        _globalEnabledToolNames = ResolveGlobalEnabledToolNames(_config);
        _chatClientRegistry = chatClientRegistry
                              ?? runtimeContext?.ChatClientRegistry
                              ?? new ChatClientRegistry(new ModelProviderRegistry([]));

        _runtimeContext = runtimeContext ?? new AgentRuntimeContext
        {
            Config = config,
            ChatClient = chatClient,
            ChatClientRegistry = _chatClientRegistry,
            WorkspacePath = workspacePath,
            BotPath = dotcraftPath,
            MemoryStore = memoryStore,
            SkillsLoader = skillsLoader,
            ContextPageManager = contextPageManager ?? new ContextPageManager(),
            ApprovalService = approvalService,
            PathBlacklist = blacklist,
            TraceCollector = traceCollector
        };
        if (remoteToolHostClient is not null)
        {
            _runtimeContext = new AgentRuntimeContext(_runtimeContext)
            {
                WorldStateSections =
                [
                    .. _runtimeContext.WorldStateSections,
                    new RemoteToolHostSection(remoteToolHostClient)
                ]
            };
        }

        ModelRequestEvents = new ModelRequestEvents(_runtimeContext.TelemetryEvents);
        _supplementalToolSource = new ModeSupplementalToolSource(_planStore, _onPlanUpdated);
        _userCoordinationToolSource = new UserCoordinationToolSource();
        _remoteToolHostControlSource = remoteToolHostClient is null
            ? null
            : new RemoteToolHostControlSource(remoteToolHostClient, new RemoteLocalWorkspace(
                workspacePath, _runtimeContext.UserDataPath, approvalService, blacklist,
                _runtimeContext.RequireApprovalOutsideWorkspace ?? config.Tools.File.RequireApprovalOutsideWorkspace,
                _runtimeContext.WorkspaceRoots, config.Tools.File.MaxTransferBytes));
        _toolSources = (toolSources ?? [])
            .Append(_supplementalToolSource)
            .Append(_userCoordinationToolSource)
            .Concat(_remoteToolHostControlSource is null ? [] : [_remoteToolHostControlSource])
            .ToArray();
    }

    /// <summary>
    /// Process-level agent runtime context (workspace root, memory, skills).
    /// Per-thread overrides are passed to the snapshot and agent construction methods.
    /// </summary>
    public AgentRuntimeContext RuntimeContext => _runtimeContext;

    internal ModelRequestEvents ModelRequestEvents { get; }

    /// <summary>Gets the effective workspace-scoped tool sources.</summary>
    public IReadOnlyList<IToolSource> ToolSources => GetToolSources();

    /// <summary>Gets the effective tool sources for a thread, layering its thread-scoped contributions on top of the workspace ones. The registry owns membership when it holds any source; the constructor-injected list is the fallback.</summary>
    public IReadOnlyList<IToolSource> GetToolSources(string? threadId = null)
    {
        var contributed = _runtimeContext.Contributions?.ResolveHostOwned(threadId);
        if (contributed is not { Count: > 0 })
            return _toolSources;

        var sources = new List<IToolSource>(contributed.Count + 3);
        sources.AddRange(contributed);
        sources.Add(_supplementalToolSource);
        sources.Add(_userCoordinationToolSource);
        if (_remoteToolHostControlSource is not null)
            sources.Add(_remoteToolHostControlSource);
        return sources;
    }

    /// <summary>Releases resources owned by thread-scoped sources.</summary>
    public async ValueTask ReleaseThreadToolResourcesAsync(
        string threadId,
        CancellationToken cancellationToken = default)
    {
        foreach (var source in GetToolSources(threadId).OfType<IThreadScopedToolSource>())
            await source.ReleaseThreadAsync(threadId, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Releases superseded thread resources that are no longer reachable by a running Turn.</summary>
    public async ValueTask ReleaseRetiredThreadToolResourcesAsync(
        string threadId,
        CancellationToken cancellationToken = default)
    {
        foreach (var source in GetToolSources(threadId).OfType<IThreadRetiredToolResourceSource>())
        {
            await source.ReleaseRetiredThreadResourcesAsync(threadId, cancellationToken)
                .ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Gets the last created tools for inspection.
    /// </summary>
    public IReadOnlyList<AITool>? LastCreatedTools { get; private set; }

    /// <summary>
    /// Gets the plan store for persisting plan files.
    /// </summary>
    public PlanStore? PlanStore => _planStore;

    internal async Task CheckOffTodosAsync(string threadId)
    {
        if (_planStore is null
            || await _planStore.LoadStructuredPlanAsync(threadId) is not { } plan
            || plan.Todos.LastOrDefault() is not { Status: PlanTodoStatus.InProgress } last
            || !plan.Todos.SkipLast(1).All(static todo => todo.Status == PlanTodoStatus.Completed))
            return;

        last.Status = PlanTodoStatus.Completed;

        plan.UpdatedAt = DateTimeOffset.UtcNow;
        await _planStore.SaveStructuredPlanAsync(threadId, plan);
        _onPlanUpdated?.Invoke(threadId, plan);
    }

    /// <summary>
    /// Gets the process-shared Remote Tool Host client that owns every thread route.
    /// </summary>
    public IRemoteToolHostClient? RemoteToolHostClient => _remoteToolHostClient;

    /// <summary>
    /// Gets the layered context-compaction pipeline (auto / reactive / manual).
    /// </summary>
    public CompactionPipeline CompactionPipeline =>
        _defaultCompactionPipeline ??= GetCompactionPipeline(string.Empty);

    /// <summary>
    /// Gets the context-compaction pipeline for a thread's effective main model.
    /// </summary>
    public CompactionPipeline GetCompactionPipeline(
        string sessionKey,
        string? providerIdOverride = null,
        string? modelOverride = null,
        AppConfig? configOverride = null,
        int? windowOverride = null)
    {
        var effectiveConfig = configOverride ?? _config;
        var runtime = _chatClientRegistry.ResolveMainRuntime(effectiveConfig, providerIdOverride, modelOverride);
        return GetCompactionPipeline(sessionKey, effectiveConfig, runtime, windowOverride);
    }

    internal CompactionPipeline GetCompactionPipeline(
        string sessionKey,
        AppConfig effectiveConfig,
        EffectiveModelRuntime runtime,
        int? windowOverride = null)
    {
        var compactionConfig = ModelCatalog.ResolveCompactionConfig(
            effectiveConfig, runtime.Model, runtime.ModelMetadata?.ContextWindow, runtime.ContextBudget, windowOverride);
        var key = CompactionPipelineKey.From(
            string.IsNullOrWhiteSpace(sessionKey) ? string.Empty : sessionKey.Trim(),
            runtime,
            compactionConfig);

        return _compactionPipelines.GetOrAdd(key, static (pipelineKey, state) =>
        {
            var (factory, resolvedConfig, config) = state;
            var runtime = pipelineKey.Runtime;
            var baseChatClient = factory._compactionChatClientOverride
                ?? factory._chatClientOverride
                ?? factory._chatClientRegistry.GetChatClient(runtime);
            return new CompactionPipeline(
                resolvedConfig,
                ProviderChatClientAdapters.CreateRequestAdaptedClient(
                    baseChatClient,
                    config,
                    runtime,
                    useDefaultReasoning: false,
                    events: factory.ModelRequestEvents),
                factory._traceCollector,
                new MaintenanceForkCacheOptions(
                    pipelineKey.Runtime.Protocol,
                    config.PromptCaching,
                    pipelineKey.Runtime.Model),
                factory._runtimeContext.Contributions,
                string.IsNullOrEmpty(pipelineKey.SessionKey) ? null : pipelineKey.SessionKey,
                factory._logger);
        }, (this, compactionConfig, effectiveConfig));
    }

    /// <summary>
    /// Gets or creates a token tracker for the specified session.
    /// </summary>
    public TokenTracker GetOrCreateTokenTracker(string sessionKey)
    {
        return _tokenTrackers.GetOrAdd(sessionKey, _ => new TokenTracker());
    }

    /// <summary>
    /// Returns the token tracker for the specified session when one already exists.
    /// </summary>
    public TokenTracker? TryGetTokenTracker(string sessionKey)
    {
        return _tokenTrackers.TryGetValue(sessionKey, out var tracker) ? tracker : null;
    }

    /// <summary>
    /// Removes the token tracker for the specified session.
    /// </summary>
    public void RemoveTokenTracker(string sessionKey)
    {
        _tokenTrackers.TryRemove(sessionKey, out _);
        _defaultCompactionPipeline?.Forget(sessionKey);
        foreach (var pair in _compactionPipelines.Where(pair =>
                     string.Equals(pair.Key.SessionKey, sessionKey, StringComparison.Ordinal)).ToArray())
        {
            pair.Value.Forget(sessionKey);
            _compactionPipelines.TryRemove(pair.Key, out _);
        }
    }

    /// <summary>
    /// Creates default declarations from an immutable host snapshot.
    /// </summary>
    public List<AITool> CreateDefaultTools() => CreateDefaultTools(_runtimeContext);

    /// <summary>
    /// Creates default tools using the given tool context (e.g. per-thread workspace override).
    /// </summary>
    public List<AITool> CreateDefaultTools(AgentRuntimeContext toolContext)
    {
        var planning = CreateHostPlanningContext(toolContext);
        var snapshot = BuildToolSnapshotAsync(GetToolSources(toolContext.CurrentThreadId), planning, toolContext)
            .AsTask().GetAwaiter().GetResult();
        return ProjectSnapshotTools(snapshot);
    }

    /// <summary>Builds an immutable effective snapshot from source registrations.</summary>
    public async ValueTask<EffectiveToolSnapshot> BuildToolSnapshotAsync(
        IEnumerable<IToolSource> sources,
        ToolPlanningContext planningContext,
        CancellationToken cancellationToken = default)
    {
        var builder = new EffectiveToolSnapshotBuilder();
        var registrations = await builder.CollectAsync(sources, planningContext, cancellationToken)
            .ConfigureAwait(false);
        return ApplyGlobalToolExposure(
            builder.Build(ApplyToolRestrictions(registrations, planningContext), planningContext.Revision));
    }

    /// <summary>Builds a snapshot including capabilities hosted by the selected provider.</summary>
    public async ValueTask<EffectiveToolSnapshot> BuildToolSnapshotAsync(
        IEnumerable<IToolSource> sources,
        ToolPlanningContext planningContext,
        AgentRuntimeContext runtimeContext,
        CancellationToken cancellationToken = default)
    {
        var builder = new EffectiveToolSnapshotBuilder();
        var registrations = await builder.CollectAsync(sources, planningContext, cancellationToken)
            .ConfigureAwait(false);
        registrations = RemoteToolRegistrationRouter.Wrap(registrations, _remoteToolHostClient, planningContext.MemoryStores);
        return ApplyGlobalToolExposure(builder.Build(
            ApplyToolRestrictions(registrations, planningContext),
            planningContext.Revision,
            ProviderHostedCapabilityPlanner.Build(runtimeContext)));
    }

    /// <summary>Folds the restriction contribution point over the collected registrations; masking here is what makes a tool undispatchable.</summary>
    private IReadOnlyList<ToolRegistration> ApplyToolRestrictions(
        IReadOnlyList<ToolRegistration> registrations,
        ToolPlanningContext planningContext)
    {
        var restrictions = _runtimeContext.Contributions?.Resolve<IToolRestriction>(planningContext.ThreadId);
        return restrictions is not { Count: > 0 }
            ? registrations
            : ToolRestrictionApplier.Apply(registrations, restrictions, planningContext, _logger);
    }

    private EffectiveToolSnapshot ApplyGlobalToolExposure(EffectiveToolSnapshot snapshot)
    {
        if (_globalEnabledToolNames.Count == 0)
            return snapshot;

        return snapshot.WithModelExposure(definition =>
            _globalEnabledToolNames.Contains(snapshot.ProviderFlatNames[definition.Name]));
    }

    /// <summary>Dispatches a host or app call through an already frozen snapshot.</summary>
    public ValueTask<ToolExecutionResult> DispatchToolAsync(
        EffectiveToolSnapshot snapshot,
        ToolName toolName,
        JsonObject arguments,
        ToolInvocationRequest request,
        CancellationToken cancellationToken = default) =>
        _toolDispatcher.DispatchAsync(snapshot, toolName, arguments, request, cancellationToken);

    /// <summary>Projects model-visible declarations from a frozen effective snapshot.</summary>
    public static List<AITool> ProjectSnapshotTools(EffectiveToolSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        return snapshot.ModelVisibleDefinitions
            .Select(definition => (AITool)new SnapshotToolDeclarationFunction(
                snapshot.ProviderFlatNames[definition.Name],
                definition,
                definition.Name.Namespace == null
                    ? null
                    : snapshot.NamespaceDescriptions.GetValueOrDefault(definition.Name.Namespace)))
            .OrderBy(tool => tool.Name, StringComparer.Ordinal)
            .ToList();
    }

    internal static AIFunction ProjectSnapshotDefinition(
        EffectiveToolSnapshot snapshot,
        ToolDefinition definition) =>
        new SnapshotToolDeclarationFunction(
            snapshot.ProviderFlatNames[definition.Name],
            definition,
            definition.Name.Namespace == null
                ? null
                : snapshot.NamespaceDescriptions.GetValueOrDefault(definition.Name.Namespace));

    /// <summary>
    /// Creates a schema-stable tool list for the given <see cref="AgentMode"/>.
    /// Mode restrictions are enforced at invocation time.
    /// </summary>
    public List<AITool> CreateToolsForMode(AgentMode mode) => CreateToolsForMode(mode, _runtimeContext);

    /// <summary>
    /// Creates tools for the given mode using the specified tool context (e.g. per-thread workspace override).
    /// </summary>
    public List<AITool> CreateToolsForMode(AgentMode mode, AgentRuntimeContext toolContext)
    {
        var tools = CreateDefaultTools(toolContext);

        tools = ApplyResultLimits(tools, toolContext.WorkspacePath, toolContext.BotPath);
        tools = SortTools(ToolSchemaSanitizer.SanitizeTools(tools));

        return tools;
    }

    /// <summary>
    /// Creates the default AI agent with all registered tools.
    /// </summary>
    public ChatClientAgent CreateDefaultAgent()
        => CreateAgentForMode(AgentMode.Agent);

    /// <summary>
    /// Creates an AI agent configured for the specified mode.
    /// </summary>
    public ChatClientAgent CreateAgentForMode(AgentMode mode, AgentModeManager? modeManager = null)
    {
        var planning = CreateHostPlanningContext(_runtimeContext);
        var snapshot = BuildToolSnapshotAsync(GetToolSources(_runtimeContext.CurrentThreadId), planning, _runtimeContext)
            .AsTask().GetAwaiter().GetResult();
        var tools = ProjectSnapshotTools(snapshot);
        return CreateAgentWithToolsAndSnapshot(
            tools,
            snapshot,
            planning,
            modeManager,
            _runtimeContext);
    }

    private static ToolPlanningContext CreateHostPlanningContext(
        AgentRuntimeContext context) =>
        new(
            context.CurrentThreadId ?? "host",
            turnId: null,
            context.WorkspacePath,
            context.BotPath,
            profile: null,
            providerCapabilities: context.CurrentThreadSource?.SubAgent is null ? [] : ["subagent-child"],
            revision: 1,
            workspaceRoots: context.WorkspaceRoots,
            requireApprovalOutsideWorkspace: context.RequireApprovalOutsideWorkspace);

    /// <summary>
    /// Creates an AI agent with the specified tools.
    /// </summary>
    public ChatClientAgent CreateAgentWithTools(List<AITool> tools, AgentModeManager? modeManager = null) =>
        BuildAgent(tools, modeManager, _runtimeContext, instructions: null);

    /// <summary>
    /// Creates an AI agent with the specified tools and tool context (e.g. per-thread workspace override).
    /// </summary>
    public ChatClientAgent CreateAgentWithTools(List<AITool> tools, AgentModeManager? modeManager, AgentRuntimeContext toolContext) =>
        BuildAgent(tools, modeManager, toolContext, instructions: null);

    /// <summary>Creates an agent whose source-backed declarations execute through the common dispatcher.</summary>
    public ChatClientAgent CreateAgentWithSnapshot(
        EffectiveToolSnapshot snapshot,
        ToolPlanningContext planningContext,
        AgentModeManager? modeManager,
        AgentRuntimeContext toolContext,
        string? instructions = null)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        ArgumentNullException.ThrowIfNull(planningContext);
        return CreateAgentWithToolsAndSnapshot(
            ProjectSnapshotTools(snapshot),
            snapshot,
            planningContext,
            modeManager,
            toolContext,
            instructions);
    }

    public ChatClientAgent CreateAgentWithToolsAndSnapshot(
        List<AITool> tools,
        EffectiveToolSnapshot snapshot,
        ToolPlanningContext planningContext,
        AgentModeManager? modeManager,
        AgentRuntimeContext toolContext,
        string? instructions = null,
        string? appendSystemPrompt = null)
    {
        if (!planningContext.HasExactTools)
            PrepareSnapshotDeferredTools(snapshot, toolContext, tools);
        return BuildAgent(
            tools,
            modeManager,
            toolContext,
            instructions,
            (invocation, cancellationToken) => DispatchSnapshotInvocationAsync(
                snapshot,
                planningContext,
                invocation,
                cancellationToken),
            snapshot.ModelHiddenDefinitions
                .Concat(snapshot.DeferredDefinitions.Values.SelectMany(static group => group))
                .Select(definition => snapshot.ProviderFlatNames[definition.Name]),
            planningContext.HasExactTools,
            planningContext.ReplacesSystemPrompt,
            appendSystemPrompt);
    }

    private void PrepareSnapshotDeferredTools(
        EffectiveToolSnapshot snapshot,
        AgentRuntimeContext context,
        List<AITool> directTools)
    {
        context.DeferredToolActivationIndex = null;
        var registration = snapshot.Registrations.Values
            .FirstOrDefault(DeferredToolSearchRuntime.IsRegistration);
        if (registration?.Binding.Runtime is not DeferredToolSearchRuntime runtime)
            return;

        var providerFlatName = snapshot.ProviderFlatNames[registration.Definition.Name];
        directTools.RemoveAll(tool => string.Equals(tool.Name, providerFlatName, StringComparison.Ordinal));
        context.DeferredToolActivationIndex = runtime.ActivationIndex;
        if (runtime.Plan.Mode == DeferredToolLoadingMode.Native)
        {
            directTools.Add(string.Equals(
                    runtime.Plan.ProviderProtocol,
                    ModelProviderProtocols.AnthropicMessages,
                    StringComparison.Ordinal)
                ? new AnthropicToolSearchTool(runtime.ActivationIndex, runtime.Plan.MaxSearchResults)
                : new NativeToolSearchTool(runtime.ActivationIndex, runtime.Plan.MaxSearchResults));
        }
        else
        {
            directTools.Add(ToolSearchTool.CreateCanonicalFunction(
                runtime.ActivationIndex,
                runtime.Plan.MaxSearchResults));
        }
    }

    /// <summary>
    /// Creates an AI agent with explicit system instructions (e.g. ephemeral commit-message assistant).
    /// </summary>
    public ChatClientAgent CreateAgentWithTools(
        List<AITool> tools,
        AgentModeManager? modeManager,
        AgentRuntimeContext toolContext,
        string? instructions) =>
        BuildAgent(tools, modeManager, toolContext, instructions);

    private ChatClientAgent BuildAgent(
        List<AITool> tools,
        AgentModeManager? modeManager,
        AgentRuntimeContext ctx,
        string? instructions = null,
        Func<FunctionInvocationContext, CancellationToken, ValueTask<object?>>? functionInvoker = null,
        IEnumerable<string>? indirectToolNames = null,
        bool hasExactTools = false,
        bool replaceDefaultPrompt = false,
        string? appendSystemPrompt = null)
    {
        // Snapshot-backed declarations execute through ToolDispatcher, which owns the
        // common policy and hook pipeline. Keep client-side evaluators only
        // for host-created agents that do not have a dispatcher invocation delegate.
        var usesSnapshotDispatcher = functionInvoker != null;
        tools = SortTools(ToolSchemaSanitizer.SanitizeTools(tools));
        LastCreatedTools = tools;

        var deferredRegistry = hasExactTools ? null : ctx.DeferredToolActivationIndex;
        var runtime = ctx.ModelRuntime ?? ctx.ChatClientRegistry.ResolveMainRuntime(
            ctx.Config,
            ctx.EffectiveProviderId,
            ctx.EffectiveMainModel);
        IList<AITool>? deferredInvocationTools = deferredRegistry switch
        {
            { Mode: DeferredToolLoadingMode.Native }
                when string.Equals(
                    runtime.Protocol,
                    ModelProviderProtocols.OpenAIResponses,
                    StringComparison.Ordinal) => deferredRegistry.DeferredTools.Values.ToArray(),
            not null => deferredRegistry.ActivatedToolsList,
            _ => null
        };

        // Default chain, outermost first:
        // TracingChatClient => StreamingFunctionInvokingChatClient => [DynamicToolInjectionChatClient]
        // => ImageContentSanitizingChatClient => [AnthropicDeferredToolCatalogChatClient]
        // => [PromptCacheWarmingChatClient] => provider request adapters => ModelCallTelemetryChatClient
        // => provider-specific clients.
        var streamOptOutTools = BuildStreamOptOutToolNames(
            tools, deferredRegistry?.DeferredTools.Values);
        var promptCaching = ctx.Config.PromptCaching;
        var warmsPromptCache = !replaceDefaultPrompt && promptCaching.Warming
            && string.Equals(runtime.Protocol, ModelProviderProtocols.AnthropicMessages, StringComparison.Ordinal)
            && promptCaching.ShouldApply(runtime.Model);
        var pipelineContext = new ChatPipelineContext(ctx.CurrentThreadId)
        {
            Host = new ChatPipelineHostInputs
            {
                TraceCollector = _traceCollector,
                DeferredTools = deferredRegistry,
                HookRunner = usesSnapshotDispatcher ? null : _hookRunner,
                TextOnlyToolResults = runtime.Protocol == ModelProviderProtocols.OpenAIChatCompletions,
                AudioToolResults = runtime.Protocol == ModelProviderProtocols.GoogleInteractions,
                CreateFunctionInvokingClient = innerClient =>
                {
                    var fic = new StreamingFunctionInvokingChatClient(innerClient)
                    {
                        AllowConcurrentInvocation = true,
                        RunsAlone = WorktreeToolNames.All.Contains,
                        EnableToolCallArgumentPreviews = true,
                        ModeToolPolicy = usesSnapshotDispatcher
                            ? null
                            : BuildInvocationPolicy(modeManager, ctx.ToolInvocationPolicy),
                        ToolCallPolicy = usesSnapshotDispatcher ? null : ctx.ToolCallPolicy,
                        IsStreamableTool = name => !streamOptOutTools.Contains(name),
                        ToolResultRoundProcessor = contents => ToolResultBudget.Apply(
                            contents,
                            ctx.WorkspacePath,
                            ctx.BotPath,
                            ctx.CurrentThreadId,
                            ctx.Config.Tools.ResultLimits.SpillPreviewLines)
                    };
                    fic.FunctionInvoker = functionInvoker;
                    if (deferredInvocationTools != null)
                        fic.AdditionalTools = deferredInvocationTools;
                    return fic;
                }
            }
        };
        var baseChatClient = ctx.ChatClient
            ?? _chatClientOverride
            ?? _chatClientRegistry.GetChatClient(runtime);
        var steeringMode = baseChatClient.GetService<ModelSteeringPolicy>()?.Mode ?? ModelSteeringMode.Immediate;
        var chatClientBuilder = new ChatClientBuilder(baseChatClient);
        var reasoning = ResolveRequestReasoning(ctx, runtime);
        ProviderChatClientAdapters.UseProviderAdapters(
            chatClientBuilder,
            ctx.Config,
            runtime,
            reasoning,
            ctx.EffectiveSpeed,
            ctx.Config.PromptCaching);
        chatClientBuilder.Use(innerClient => new ModelCallTelemetryChatClient(
            innerClient, ctx.Config, runtime, ProviderRequestKind.Turn, ModelRequestEvents));
        IChatClient requestAdaptedChatClient = chatClientBuilder.Build();
        if (warmsPromptCache)
            requestAdaptedChatClient = new PromptCacheWarmingChatClient(requestAdaptedChatClient, promptCaching.ResolveTtl());
        if (deferredRegistry is { Mode: DeferredToolLoadingMode.Native }
            && string.Equals(runtime.Protocol, ModelProviderProtocols.AnthropicMessages, StringComparison.Ordinal))
        {
            requestAdaptedChatClient = new AnthropicDeferredToolCatalogChatClient(
                requestAdaptedChatClient,
                deferredRegistry);
        }

        var configuredChatClient = ChatMiddlewareCatalog.Compose(
            hasExactTools || replaceDefaultPrompt ? null : ctx.Contributions,
            requestAdaptedChatClient,
            pipelineContext,
            _logger);
        var chatOptions = CreateChatOptions(tools, reasoning, runtime, instructions);
        if (replaceDefaultPrompt)
            chatOptions.Instructions = ThreadCompositionContextProvider.JoinInstructions(instructions, appendSystemPrompt);

        AgentPromptInputs? promptInputs = null;
        Func<AIContextProvider>? createBuiltInProvider = null;

        // Custom instructions: compose no context pipeline so ChatOptions.Instructions is the system prompt (e.g. commit-suggest).
        if (!replaceDefaultPrompt && string.IsNullOrWhiteSpace(instructions))
        {
            var callableToolNames = Array.AsReadOnly(
                tools.Select(static tool => tool.Name)
                    .Concat(indirectToolNames ?? [])
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .OrderBy(static name => name, StringComparer.OrdinalIgnoreCase)
                    .ToArray());

            IReadOnlyList<string>? deferredServerNames = ResolveDeferredMcpServerNames(deferredRegistry);
            var toolNames = tools.Select(static tool => tool.Name).ToArray();
            var sortedToolNames = Array.AsReadOnly(
                toolNames
                    .OrderBy(static name => name, StringComparer.OrdinalIgnoreCase)
                    .ToArray());
            promptInputs = new AgentPromptInputs
            {
                ToolNames = sortedToolNames,
                CallableToolNames = callableToolNames,
                DeferredMcpServerNames = deferredServerNames,
                SkillsPolicy = ctx.SkillsPolicy
            };
            // Reads the same inputs a replacement of the memory target sees, so both compose from one set of facts.
            createBuiltInProvider = () => new MemoryContextProvider(
                ctx.MemoryEnabled ? ctx.MemoryStore : null,
                ctx.SkillsLoader,
                ctx.BotPath,
                ctx.WorkspacePath,
                () => promptInputs.CallableToolNames,
                deferredMcpServerNames: promptInputs.DeferredMcpServerNames,
                contextPageManager: ctx.ContextPageManager,
                threadId: ctx.CurrentThreadId,
                originChannel: ctx.CurrentOriginChannel,
                loggerFactory: _loggerFactory,
                contributions: ctx.Contributions,
                skillsPolicy: promptInputs.SkillsPolicy,
                attachedMemoryStores: ctx.MemoryStores?.Attached,
                commitAttribution: ctx.Config.CommitAttribution,
                memoryPolicy: () => MemoryPolicy.From(ctx.Config.Memory),
                personalMemoryStore: ctx.MemoryStores?.Personal,
                compactionEnabled: ctx.Config.Compaction.AutoCompactEnabled || ctx.Config.Compaction.ReactiveCompactEnabled,
                identifyAsEmbedded: ctx.IdentifyAsEmbedded);
        }

        // Caller-supplied instructions run with no context pipeline at all, contributions included.
        var contextProviders = promptInputs is null
            ? null
            : AgentContextProviderComposer.Compose(
                ctx.Contributions,
                new AgentContextRequest(ctx.CurrentThreadId, ctx.WorkspacePath, ctx.BotPath)
                {
                    PromptInputs = promptInputs,
                    CreateBuiltInProvider = createBuiltInProvider,
                    TraceCollector = _traceCollector
                },
                _logger);

        if (hasExactTools || (!replaceDefaultPrompt && !string.IsNullOrEmpty(appendSystemPrompt)))
        {
            contextProviders =
            [
                .. contextProviders ?? [],
                new ThreadCompositionContextProvider(
                    replaceDefaultPrompt ? null : appendSystemPrompt,
                    hasExactTools ? tools : null)
            ];
        }

        return new ChatClientAgent(
            configuredChatClient,
            new ChatClientAgentOptions
            {
                Name = "DotCraft",
                MessageOrigin = new ProviderMessageOrigin(runtime.ProviderId, runtime.Protocol, runtime.Model),
                SteeringMode = steeringMode,
                ChatOptions = chatOptions,
                AIContextProviders = contextProviders
            });
    }

    private async ValueTask<object?> DispatchSnapshotInvocationAsync(
        EffectiveToolSnapshot snapshot,
        ToolPlanningContext planningContext,
        FunctionInvocationContext invocation,
        CancellationToken cancellationToken)
    {
        var canonicalName = ResolveInvocationToolName(snapshot, invocation.CallContent);
        if (canonicalName is null)
        {
            if (planningContext.HasExactTools)
                return StreamingFunctionInvokingChatClient.CreateToolFailureResult(
                    invocation.CallContent.CallId, "The tool is not available in this Turn.", ToolErrorCodes.NotFound);

            if (ProviderFunctionCallMetadata.TryGetNamespace(
                    invocation.CallContent,
                    out var unresolvedNamespace))
            {
                return $"{ToolErrorCodes.NotFound}: Tool " +
                       $"'{unresolvedNamespace}.{invocation.CallContent.Name}' is not available in this Turn.";
            }

            return await invocation.Function.InvokeAsync(invocation.Arguments, cancellationToken).ConfigureAwait(false);
        }

        if (snapshot.Registrations.TryGetValue(canonicalName.Value, out var registration)
            && registration.Definition.FreeformInput is not null)
        {
            ProviderFunctionCallMetadata.MarkCustomToolCall(invocation.CallContent);
        }

        var arguments = new JsonObject();
        foreach (var (key, value) in invocation.Arguments)
            arguments[key] = value is JsonNode node
                ? node.DeepClone()
                : JsonSerializer.SerializeToNode(value, SessionWireJsonOptions.Default);

        var executionContext = ToolExecutionRuntimeScope.Current;
        if (executionContext is not null
            && !string.Equals(planningContext.ThreadId, "host", StringComparison.Ordinal)
            && !string.Equals(executionContext.ThreadId, planningContext.ThreadId, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("The active tool execution scope does not match the planned thread.");
        }

        var invocationThreadId = executionContext?.ThreadId ?? planningContext.ThreadId;
        var invocationTurnId = executionContext?.TurnId ?? planningContext.TurnId;
        using var hookFeedback = planningContext.HasExactTools || planningContext.ReplacesSystemPrompt
            ? StreamingToolFeedbackRuntimeScope.Set(static _ => { })
            : null;
        var result = await _toolDispatcher.DispatchAsync(
            snapshot,
            canonicalName.Value,
            arguments,
            new ToolInvocationRequest(
                invocationThreadId,
                invocationTurnId,
                invocation.CallContent.CallId,
                ToolInvocationAudience.Model,
                WorkspacePath: planningContext.Location?.Directory ?? planningContext.WorkspacePath,
                TurnServices: executionContext?.TurnServices,
                IsSubagent: executionContext?.IsSubagent ?? false,
                ParentThreadId: executionContext?.ParentThreadId),
            cancellationToken).ConfigureAwait(false);
        if (result.Success && result.Directive == ToolExecutionDirective.TerminateTurn)
            invocation.Terminate = true;
        if (result.Success)
            return result.ProviderResult
                ?? (object?)(result.ContentItems is null ? null : result.ContentItems.ToList())
                ?? result.Content;

        var errorCode = result.Error?.Code ?? ToolErrorCodes.ExecutionFailed;
        var message = !string.IsNullOrWhiteSpace(result.Content)
            ? result.Content
            : result.Error is null
                ? $"{errorCode}: Tool execution failed."
                : $"{errorCode}: {result.Error.Message}";
        return StreamingFunctionInvokingChatClient.CreateToolFailureResult(
            invocation.CallContent.CallId,
            message,
            errorCode);
    }

    private static ToolName? ResolveInvocationToolName(
        EffectiveToolSnapshot snapshot,
        FunctionCallContent call)
    {
        if (ProviderFunctionCallMetadata.TryGetNamespace(call, out var toolNamespace))
            return snapshot.TryResolveProviderNamespacedName(toolNamespace, call.Name, out var composite)
                ? composite
                : null;

        return snapshot.TryResolveProviderFlatName(call.Name, out var flatName)
            ? flatName
            : null;
    }

    private sealed class SnapshotToolDeclarationFunction(
        string providerFlatName,
        ToolDefinition definition,
        string? namespaceDescription)
        : AIFunction, ICanonicalToolIdentityMetadata, IGeneratedToolMetadata, IOpenAIResponsesFunctionToolMetadata
    {
        public override string Name => providerFlatName;
        public ToolName CanonicalToolName => definition.Name;
        public string ProviderFlatName => providerFlatName;
        public string? ToolNamespaceDescription => namespaceDescription;
        public override string Description => definition.Description;
        public override JsonElement JsonSchema => definition.InputSchema;
        public override JsonElement? ReturnJsonSchema => definition.OutputSchema;
        public override MethodInfo? UnderlyingMethod => null;
        public override JsonSerializerOptions JsonSerializerOptions => SessionWireJsonOptions.Default;
        public bool StreamArgumentsEnabled =>
            !definition.Annotations.TryGetValue("dotcraft/streamArguments", out var value)
            || value.ValueKind != JsonValueKind.False;
        public int? MaxResultChars =>
            definition.Annotations.TryGetValue("dotcraft/maxResultChars", out var value)
            && value.TryGetInt32(out var limit)
                ? limit
                : null;
        public bool RpcEligible => RemoteToolMetadata.IsRpcEligible(definition);
        public bool ReturnsContent => ToolContentMetadata.ReturnsContent(definition);
        public ToolPresentationDescriptor? Presentation => definition.Presentation;
        public bool ReservedSchema => ReservedToolSchema.IsReserved(definition);
        public bool? Strict => ReservedSchema ? false : null;
        public ToolFreeformInput? FreeformInput => definition.FreeformInput;

        protected override ValueTask<object?> InvokeCoreAsync(
            AIFunctionArguments arguments,
            CancellationToken cancellationToken) =>
            ValueTask.FromException<object?>(new InvalidOperationException(
                "Snapshot tool declarations must be invoked through the common dispatcher."));
    }

    /// <summary>
    /// Gets the hook runner, if configured.
    /// </summary>
    public HookRunner? HookRunner => _hookRunner;

    /// <summary>
    /// Wraps tools with hook interceptors when PreToolUse/PostToolUse hooks are configured.
    /// Each <see cref="AIFunction"/> is wrapped in a <see cref="HookWrappedFunction"/>
    /// that runs hooks before/after tool execution.
    /// Session ID is resolved dynamically from <see cref="Tracing.TracingChatClient.CurrentSessionKey"/>.
    /// </summary>
    public List<AITool> ApplyHooks(List<AITool> tools)
    {
        if (_hookRunner == null || !_hookRunner.HasToolHooks)
        {
            if (Diagnostics.DebugModeService.IsEnabled())
                _logger.LogDebug(
                    "Hook wrapping skipped (HookRunnerPresent: {HookRunnerPresent}, HasToolHooks: {HasToolHooks})",
                    _hookRunner != null,
                    _hookRunner?.HasToolHooks);
            return tools;
        }

        var wrappedCount = 0;
        var result = tools.Select<AITool, AITool>(tool => tool switch
        {
            AIFunction fn => Wrap(fn),
            _ => tool
        }).ToList();

        if (Diagnostics.DebugModeService.IsEnabled())
            _logger.LogDebug("Hook wrapping applied to {WrappedCount}/{ToolCount} tools", wrappedCount, tools.Count);

        return result;

        AITool Wrap(AIFunction fn)
        {
            wrappedCount++;
            return new HookWrappedFunction(fn, _hookRunner);
        }
    }

    /// <summary>
    /// Wraps each <see cref="AIFunction"/> with <see cref="ResultSizeLimitingFunction"/> so oversized
    /// tool outputs are spilled to disk with a preview. Skips functions already wrapped.
    /// </summary>
    public List<AITool> ApplyResultLimits(List<AITool> tools, string workspacePath, string dataPath)
    {
        var globalMax = _config.Tools.ResultLimits.MaxToolResultChars;
        var previewLines = _config.Tools.ResultLimits.SpillPreviewLines;

        return [.. tools.Select<AITool, AITool>(tool => tool switch
        {
            ToolSchemaSanitizingFunction => tool,
            AIFunction fn when fn is not ResultSizeLimitingFunction => Wrap(fn),
            _ => tool
        })];

        AITool Wrap(AIFunction fn)
        {
            var limit = GeneratedToolMetadataResolver.TryGet(fn, out var metadata) && metadata.MaxResultChars.HasValue
                ? metadata.MaxResultChars.Value
                : Math.Max(0, globalMax);
            return new ResultSizeLimitingFunction(fn, limit, workspacePath, dataPath, previewLines);
        }
    }

    private static HashSet<string> ResolveGlobalEnabledToolNames(AppConfig config)
    {
        return config.EnabledTools.Count == 0
            ? []
            : new HashSet<string>(config.EnabledTools, StringComparer.OrdinalIgnoreCase);
    }

    internal static IReadOnlyList<string>? ResolveDeferredMcpServerNames(DeferredToolActivationIndex? deferredRegistry)
    {
        if (deferredRegistry == null || deferredRegistry.Entries.Count == 0)
            return null;

        var names = deferredRegistry.Entries.Values
            .Select(static entry => entry.Source)
            .Where(static name => !string.IsNullOrWhiteSpace(name))
            .Select(static name => name!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(static name => name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        return names.Length > 0 ? names : null;
    }

    private static List<AITool> SortTools(IEnumerable<AITool> tools) =>
        tools
            .OrderBy(t => t.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(t => t.GetType().FullName, StringComparer.Ordinal)
            .ToList();

    /// <summary>
    /// Builds the set of tool names that should opt out of streaming argument deltas.
    /// Generated tools expose the policy through generated metadata; legacy or dynamic
    /// wrappers fall back to inspecting <c>UnderlyingMethod</c> when one is available.
    /// </summary>
    internal static HashSet<string> BuildStreamOptOutToolNames(
        IEnumerable<AITool> primary,
        IEnumerable<AITool>? additional = null)
    {
        var optOut = new HashSet<string>(StringComparer.Ordinal);
        CollectOptOuts(primary, optOut);
        if (additional != null)
            CollectOptOuts(additional, optOut);
        return optOut;
    }

    private static void CollectOptOuts(IEnumerable<AITool> tools, HashSet<string> optOut)
    {
        foreach (var tool in tools)
        {
            if (tool is not AIFunction fn)
                continue;

            if (GeneratedToolMetadataResolver.TryGet(fn, out var metadata))
            {
                if (!metadata.StreamArgumentsEnabled)
                    optOut.Add(fn.Name);
                continue;
            }

            var method = fn.UnderlyingMethod;
            if (method is null)
                continue;

            if (StreamArgumentsOptOutCache.GetOrAdd(method, static methodInfo =>
                Attribute.GetCustomAttribute(
                    methodInfo,
                    typeof(StreamArgumentsAttribute),
                    inherit: true) is StreamArgumentsAttribute { Enabled: false }))
            {
                optOut.Add(fn.Name);
            }
        }
    }

    private static Func<FunctionInvocationContext, ModeToolPolicyDecision>? BuildInvocationPolicy(
        AgentModeManager? modeManager,
        Func<FunctionInvocationContext, ModeToolPolicyDecision>? threadPolicy)
    {
        Func<FunctionInvocationContext, ModeToolPolicyDecision>? modePolicy =
            modeManager == null ? null : new ModeToolPolicy(modeManager).Evaluate;
        if (modePolicy == null)
            return threadPolicy;
        if (threadPolicy == null)
            return modePolicy;

        return context =>
        {
            var modeDecision = modePolicy(context);
            return modeDecision.Kind == ModeToolPolicyDecisionKind.Allow
                ? threadPolicy(context)
                : modeDecision;
        };
    }

    private static AppConfig.ReasoningConfig ResolveRequestReasoning(AgentRuntimeContext ctx, EffectiveModelRuntime runtime)
    {
        var reasoning = ctx.EffectiveReasoning;
        if (ctx.CurrentThreadSource?.SubAgent == null || reasoning.Effort != ModelReasoningEffort.Persistent)
            return reasoning;
        var defaultEffort = ModelThinkingAdapterResolver.ResolveReasoningCapability(ctx.Config, runtime)?.DefaultEffort
            ?? ProviderReasoningEffort.Medium;
        return new AppConfig.ReasoningConfig
        {
            Enabled = reasoning.Enabled,
            Effort = defaultEffort.ToModelReasoningEffort(),
            Output = reasoning.Output
        };
    }

    private ChatOptions CreateChatOptions(
        IEnumerable<AITool> tools,
        AppConfig.ReasoningConfig reasoningConfig,
        EffectiveModelRuntime runtime,
        string? instructions = null)
    {
        var chatOptions = new ChatOptions
        {
            Tools = [.. tools],
            AllowMultipleToolCalls = runtime.IsChatGptOAuth && runtime.IsOpenAIResponses
                ? true
                : null
        };

        reasoningConfig.ApplyTo(chatOptions);
        if (!string.IsNullOrWhiteSpace(instructions))
            chatOptions.Instructions = instructions;

        return chatOptions;
    }

    /// <summary>
    /// Disposes all resources created by tool providers.
    /// </summary>
    public async ValueTask DisposeAsync()
    {
        // Only the constructor-injected sources are owned here; registry contributions have their own handles.
        foreach (var source in _toolSources.OfType<IAsyncDisposable>())
            await source.DisposeAsync();
        foreach (var disposable in _runtimeContext.DisposableResources)
        {
            await disposable.DisposeAsync();
        }
        _runtimeContext.DisposableResources.Clear();
    }
}
