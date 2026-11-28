using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using DotCraft.Contributions;
using DotCraft.Memory;
using DotCraft.Sessions;
using DotCraft.Tools;
using DotCraft.Tracing;
using DotCraft.Context.WorldState;

namespace DotCraft.Runtime;

/// <summary>The explicit set of contribution contracts admitted across the collectible boundary.</summary>
internal static class PluginContributionAdapters
{
    public static TContract Adapt<TContract>(TContract target, PluginInvocation invocation)
        where TContract : class, IContributionContract
    {
        object adapted = target switch
        {
            IModelBackendSource value when typeof(TContract) == typeof(IModelBackendSource) =>
                new PluginModelBackendSourceAdapter(value, invocation),
            IProviderUsageSource value when typeof(TContract) == typeof(IProviderUsageSource) =>
                new ProviderUsageSourceAdapter(value, invocation),
            ISystemPromptSection value when typeof(TContract) == typeof(ISystemPromptSection) =>
                new SystemPromptSectionAdapter(value, invocation),
            ISystemPromptAssembler value when typeof(TContract) == typeof(ISystemPromptAssembler) =>
                new SystemPromptAssemblerAdapter(value, invocation),
            IChatContextProvider value when typeof(TContract) == typeof(IChatContextProvider) =>
                new ChatContextProviderAdapter(value, invocation),
            IThreadSystemPromptContextProvider value
                when typeof(TContract) == typeof(IThreadSystemPromptContextProvider) =>
                new ThreadPromptContextAdapter(value, invocation),
            IWorldStateSection value when typeof(TContract) == typeof(IWorldStateSection) =>
                new WorldStateSectionAdapter(value, invocation),
            IAgentContextSource value when typeof(TContract) == typeof(IAgentContextSource) =>
                new PluginAgentContextSourceAdapter(value, invocation),
            ICompactionSummarizer value when typeof(TContract) == typeof(ICompactionSummarizer) =>
                new CompactionSummarizerAdapter(value, invocation),
            ICompactableToolPolicy value when typeof(TContract) == typeof(ICompactableToolPolicy) =>
                new CompactableToolPolicyAdapter(value, invocation),
            IChatMiddleware value when typeof(TContract) == typeof(IChatMiddleware) =>
                new PluginChatMiddlewareAdapter(value, invocation),
            IToolSource value when typeof(TContract) == typeof(IToolSource) => value,
            IToolPolicyEvaluator value when typeof(TContract) == typeof(IToolPolicyEvaluator) =>
                new ToolPolicyAdapter(value, invocation),
            IToolApprovalEvaluator value when typeof(TContract) == typeof(IToolApprovalEvaluator) =>
                new ToolApprovalAdapter(value, invocation),
            IToolInvocationRecorder value when typeof(TContract) == typeof(IToolInvocationRecorder) =>
                new ToolRecorderAdapter(value, invocation),
            IToolResultNormalizer value when typeof(TContract) == typeof(IToolResultNormalizer) =>
                new ToolNormalizerAdapter(value, invocation),
            IToolRestriction value when typeof(TContract) == typeof(IToolRestriction) =>
                new ToolRestrictionAdapter(value, invocation),
            IMemoryWriteGate value when typeof(TContract) == typeof(IMemoryWriteGate) =>
                new MemoryWriteGateAdapter(value, invocation),
            IThreadLifecycleContributor value when typeof(TContract) == typeof(IThreadLifecycleContributor) =>
                new ThreadLifecycleAdapter(value, invocation),
            ITurnLifecycleContributor value when typeof(TContract) == typeof(ITurnLifecycleContributor) =>
                new TurnLifecycleAdapter(value, invocation),
            IThreadRuntimeSignalContributor value
                when typeof(TContract) == typeof(IThreadRuntimeSignalContributor) =>
                new ThreadRuntimeSignalAdapter(value, invocation),
            IBackgroundTaskKind value when typeof(TContract) == typeof(IBackgroundTaskKind) =>
                new BackgroundTaskKindAdapter(value, invocation),
            ICommitMessageSuggester value when typeof(TContract) == typeof(ICommitMessageSuggester) =>
                new CommitMessageSuggesterAdapter(value, invocation),
            ITraceSink value when typeof(TContract) == typeof(ITraceSink) =>
                new TraceSinkAdapter(value, invocation),
            _ => throw Unsupported(typeof(TContract), "The contract is not in the plugin contribution catalog.")
        };
        return (TContract)adapted;
    }

    private static InvalidOperationException Unsupported(Type contract, string reason) =>
        new($"Plugin contribution contract '{contract.FullName}' is not supported. {reason}");

    private static TResult HostOwned<TResult>(TResult result, string description)
    {
        PluginObjectGraphGuard.EnsureHostOwnedGraph(result, description);
        return result;
    }

    private sealed class SystemPromptSectionAdapter : ISystemPromptSection
    {
        private readonly PluginTarget<ISystemPromptSection> _target;
        private readonly PluginInvocation _invocation;

        public SystemPromptSectionAdapter(ISystemPromptSection target, PluginInvocation invocation)
        {
            _target = invocation.Capture(target);
            _invocation = invocation;
            Name = invocation.Invoke(() => target.Name);
        }

        public string Name { get; }

        public string? GetContent(SystemPromptSectionContext context) =>
            _invocation.Invoke(() => _target.Value.GetContent(context));
    }

    private sealed class SystemPromptAssemblerAdapter(
        ISystemPromptAssembler target,
        PluginInvocation invocation) : ISystemPromptAssembler
    {
        private readonly PluginTarget<ISystemPromptAssembler> _target = invocation.Capture(target);

        public string Assemble(string prompt, SystemPromptSectionContext context) =>
            invocation.Invoke(() => _target.Value.Assemble(prompt, context));
    }

    private sealed class ChatContextProviderAdapter(
        IChatContextProvider target,
        PluginInvocation invocation) : IChatContextProvider
    {
        private readonly PluginTarget<IChatContextProvider> _target = invocation.Capture(target);

        public string? GetSystemPromptSection() =>
            invocation.Invoke(_target.Value.GetSystemPromptSection);

        public IEnumerable<string> GetRuntimeContextLines() =>
            invocation.Snapshot(_target.Value.GetRuntimeContextLines);
    }

    private sealed class ThreadPromptContextAdapter : IThreadSystemPromptContextProvider
    {
        private readonly PluginTarget<IThreadSystemPromptContextProvider> _target;
        private readonly PluginInvocation _invocation;

        public ThreadPromptContextAdapter(
            IThreadSystemPromptContextProvider target,
            PluginInvocation invocation)
        {
            _invocation = invocation;
            ContextPageKey = invocation.Invoke(() => target.ContextPageKey);
            var placement = invocation.Invoke(() => target.Placement);
            if (placement != ThreadPromptPlacement.BaseInstructions)
            {
                throw Unsupported(
                    typeof(IThreadSystemPromptContextProvider),
                    "Collectible plugins can contribute only base-instruction thread context in this host version.");
            }
            _target = invocation.Capture(target);
        }

        public ContextPageKey ContextPageKey { get; }

        public ThreadPromptPlacement Placement => ThreadPromptPlacement.BaseInstructions;

        public string? GetSystemPromptSection(ThreadSystemPromptContext context) =>
            _invocation.Invoke(() => _target.Value.GetSystemPromptSection(context));
    }

    private sealed class CompactionSummarizerAdapter(
        ICompactionSummarizer target,
        PluginInvocation invocation) : ICompactionSummarizer
    {
        private readonly PluginTarget<ICompactionSummarizer> _target = invocation.Capture(target);

        public Task<CompactionSummaryAttempt> SummarizeAsync(
            CompactionSummaryRequest request,
            CancellationToken cancellationToken) =>
            invocation.InvokeAsync(new Func<Task<CompactionSummaryAttempt>>(async () =>
                HostOwned(
                    await _target.Value.SummarizeAsync(request, cancellationToken).ConfigureAwait(false),
                    "compaction result")));
    }

    private sealed class CompactableToolPolicyAdapter : ICompactableToolPolicy
    {
        private readonly PluginTarget<ICompactableToolPolicy> _target;
        private readonly PluginInvocation _invocation;

        public CompactableToolPolicyAdapter(ICompactableToolPolicy target, PluginInvocation invocation)
        {
            _target = invocation.Capture(target);
            _invocation = invocation;
            Name = invocation.Invoke(() => target.Name);
        }

        public string Name { get; }

        public bool? IsCompactable(string toolName) =>
            _invocation.Invoke(() => _target.Value.IsCompactable(toolName));
    }

    private sealed class ToolPolicyAdapter(
        IToolPolicyEvaluator target,
        PluginInvocation invocation) : IToolPolicyEvaluator
    {
        private readonly PluginTarget<IToolPolicyEvaluator> _target = invocation.Capture(target);

        public ValueTask<ToolDispatchDecision> EvaluateAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(new Func<ValueTask<ToolDispatchDecision>>(async () =>
                HostOwned(
                    await _target.Value
                        .EvaluateAsync(context, registration, arguments, cancellationToken)
                        .ConfigureAwait(false),
                    "tool policy decision")));
    }

    private sealed class ToolApprovalAdapter(
        IToolApprovalEvaluator target,
        PluginInvocation invocation) : IToolApprovalEvaluator
    {
        private readonly PluginTarget<IToolApprovalEvaluator> _target = invocation.Capture(target);

        public ValueTask<ToolDispatchDecision> RequestAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(new Func<ValueTask<ToolDispatchDecision>>(async () =>
                HostOwned(
                    await _target.Value
                        .RequestAsync(context, registration, arguments, cancellationToken)
                        .ConfigureAwait(false),
                    "tool approval decision")));
    }

    private sealed class ToolRecorderAdapter(
        IToolInvocationRecorder target,
        PluginInvocation invocation) : IToolInvocationRecorder
    {
        private readonly PluginTarget<IToolInvocationRecorder> _target = invocation.Capture(target);

        public ValueTask RecordStartedAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() =>
                _target.Value.RecordStartedAsync(context, registration, arguments, cancellationToken));

        public ValueTask RecordTerminalAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            ToolExecutionResult result,
            TimeSpan duration,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() =>
                _target.Value.RecordTerminalAsync(context, registration, result, duration, cancellationToken));
    }

    private sealed class ToolNormalizerAdapter(
        IToolResultNormalizer target,
        PluginInvocation invocation) : IToolResultNormalizer
    {
        private readonly PluginTarget<IToolResultNormalizer> _target = invocation.Capture(target);

        public ValueTask<ToolExecutionResult> NormalizeAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            ToolExecutionResult result,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(new Func<ValueTask<ToolExecutionResult>>(async () =>
                HostOwned(
                    await _target.Value
                        .NormalizeAsync(context, registration, result, cancellationToken)
                        .ConfigureAwait(false),
                    "normalized tool result")));
    }

    private sealed class ToolRestrictionAdapter : IToolRestriction
    {
        private readonly PluginTarget<IToolRestriction> _target;
        private readonly PluginInvocation _invocation;

        public ToolRestrictionAdapter(IToolRestriction target, PluginInvocation invocation)
        {
            _target = invocation.Capture(target);
            _invocation = invocation;
            Name = invocation.Invoke(() => target.Name);
        }

        public string Name { get; }

        public ToolRestrictionEdit? Restrict(ToolRestrictionContext context) =>
            _invocation.Invoke(() =>
                HostOwned(_target.Value.Restrict(context), "tool restriction edit"));
    }

    private sealed class MemoryWriteGateAdapter(
        IMemoryWriteGate target,
        PluginInvocation invocation) : IMemoryWriteGate
    {
        private readonly PluginTarget<IMemoryWriteGate> _target = invocation.Capture(target);

        public ValueTask<MemoryWriteDecision> EvaluateAsync(
            MemoryWriteRequest request,
            CancellationToken cancellationToken) =>
            invocation.InvokeAsync(new Func<ValueTask<MemoryWriteDecision>>(async () =>
                HostOwned(
                    await _target.Value.EvaluateAsync(request, cancellationToken).ConfigureAwait(false),
                    "memory write decision")));
    }

    private sealed class ThreadLifecycleAdapter(
        IThreadLifecycleContributor target,
        PluginInvocation invocation) : IThreadLifecycleContributor
    {
        private readonly PluginTarget<IThreadLifecycleContributor> _target = invocation.Capture(target);

        public Task OnThreadStartedAsync(
            SessionThread thread,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnThreadStartedAsync(thread, cancellationToken));

        public Task OnThreadResumedAsync(
            SessionThread thread,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnThreadResumedAsync(thread, cancellationToken));

        public Task OnThreadDeletingAsync(
            SessionThread thread,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnThreadDeletingAsync(thread, cancellationToken));
    }

    private sealed class TurnLifecycleAdapter(
        ITurnLifecycleContributor target,
        PluginInvocation invocation) : ITurnLifecycleContributor
    {
        private readonly PluginTarget<ITurnLifecycleContributor> _target = invocation.Capture(target);

        public Task OnTurnStartedAsync(
            TurnLifecycleContext context,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnTurnStartedAsync(context, cancellationToken));

        public Task OnTurnEndedAsync(
            TurnLifecycleContext context,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnTurnEndedAsync(context, cancellationToken));
    }

    private sealed class ThreadRuntimeSignalAdapter(
        IThreadRuntimeSignalContributor target,
        PluginInvocation invocation) : IThreadRuntimeSignalContributor
    {
        private readonly PluginTarget<IThreadRuntimeSignalContributor> _target = invocation.Capture(target);

        public Task OnThreadRuntimeSignalAsync(
            ThreadRuntimeSignalContext context,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(() => _target.Value.OnThreadRuntimeSignalAsync(context, cancellationToken));
    }

    private sealed class ProviderUsageSourceAdapter(
        IProviderUsageSource target,
        PluginInvocation invocation) : IProviderUsageSource
    {
        private readonly PluginTarget<IProviderUsageSource> _target = invocation.Capture(target);

        public Task<ProviderUsageSnapshot?> ReadUsageAsync(ProviderUsageRequest request, CancellationToken cancellationToken) =>
            invocation.InvokeAsync(new Func<Task<ProviderUsageSnapshot?>>(async () =>
            {
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, invocation.Stopping);
                return HostOwned(
                    await _target.Value.ReadUsageAsync(request, linked.Token).ConfigureAwait(false),
                    "provider usage");
            }));
    }

    private sealed class CommitMessageSuggesterAdapter(
        ICommitMessageSuggester target,
        PluginInvocation invocation) : ICommitMessageSuggester
    {
        private readonly PluginTarget<ICommitMessageSuggester> _target = invocation.Capture(target);

        public Task<CommitMessageSuggestionResult> SuggestAsync(
            CommitMessageSuggestionRequest parameters,
            CancellationToken cancellationToken = default) =>
            invocation.InvokeAsync(new Func<Task<CommitMessageSuggestionResult>>(async () =>
                HostOwned(
                    await _target.Value.SuggestAsync(parameters, cancellationToken).ConfigureAwait(false),
                    "commit message suggestion")));
    }

    private sealed class WorldStateSectionAdapter : IWorldStateSection
    {
        private readonly PluginTarget<IWorldStateSection> _target;
        private readonly PluginInvocation _invocation;

        public WorldStateSectionAdapter(IWorldStateSection target, PluginInvocation invocation)
        {
            _target = invocation.Capture(target);
            _invocation = invocation;
            // The id is persisted in rollouts, so it is read once and never re-crossed.
            Id = invocation.Invoke(() => target.Id);
        }

        public string Id { get; }

        public JsonNode? Snapshot(WorldStateContext context) =>
            _invocation.Invoke(() => _target.Value.Snapshot(context)?.DeepClone());

        public string? RenderDiff(WorldStateContext context, PreviousSectionState previous) =>
            _invocation.Invoke(() => _target.Value.RenderDiff(context, previous));
    }

    private sealed class BackgroundTaskKindAdapter : IBackgroundTaskKind
    {
        private readonly PluginTarget<IBackgroundTaskKind> _target;
        private readonly PluginInvocation _invocation;

        public BackgroundTaskKindAdapter(IBackgroundTaskKind target, PluginInvocation invocation)
        {
            _invocation = invocation;
            Kind = invocation.Invoke(() => target.Kind)?.Trim() ?? string.Empty;
            if (!BackgroundTaskKinds.IsValidCustomKind(Kind))
            {
                throw Unsupported(
                    typeof(IBackgroundTaskKind),
                    $"Background task kind '{Kind}' is invalid or reserved. Use lowercase ASCII letters, digits, hyphens, or underscores, and do not reuse built-in kinds.");
            }
            DisplayName = invocation.Invoke(() => target.DisplayName)?.Trim() is { Length: > 0 } displayName
                ? displayName
                : Kind;
            TaskIdPrefix = invocation.Invoke(() => target.TaskIdPrefix);
            PromptDescription = invocation.Invoke(() => target.PromptDescription);
            _target = invocation.Capture(target);
        }

        public string Kind { get; }

        public string DisplayName { get; }

        public string? TaskIdPrefix { get; }

        public string? PromptDescription { get; }

        public bool CanHandleTaskId(string taskId) =>
            _invocation.Invoke(() => _target.Value.CanHandleTaskId(taskId));

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            _invocation.InvokeAsync(new Func<Task<BackgroundTask?>>(async () =>
            {
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _invocation.Stopping);
                var found = await _target.Value.FindAsync(caller, taskId, linked.Token).ConfigureAwait(false);
                return HostOwned(found, "background task");
            }));

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            _invocation.InvokeAsync(new Func<Task<IReadOnlyList<BackgroundTask>>>(async () =>
            {
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _invocation.Stopping);
                var items = (await _target.Value.ListAsync(caller, linked.Token).ConfigureAwait(false)).ToArray();
                return (IReadOnlyList<BackgroundTask>)HostOwned(items, "background task list");
            }));

        public Task StopAsync(BackgroundTask task, CancellationToken ct) =>
            _invocation.InvokeAsync(new Func<Task>(async () =>
            {
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _invocation.Stopping);
                await _target.Value.StopAsync(task, linked.Token).ConfigureAwait(false);
            }));

        public IEnumerable<string> RunningOwnerThreadIds()
        {
            try
            {
                return _invocation.Snapshot(() => _target.Value.RunningOwnerThreadIds());
            }
            catch (PluginContributionUnavailableException)
            {
                return [];
            }
        }
    }

    private sealed class TraceSinkAdapter : ITraceSink
    {
        private readonly PluginTarget<ITraceSink> _target;
        private readonly PluginInvocation _invocation;

        public TraceSinkAdapter(ITraceSink target, PluginInvocation invocation)
        {
            _target = invocation.Capture(target);
            _invocation = invocation;
            Name = invocation.Invoke(() => target.Name);
        }

        public string Name { get; }

        public void Record(TraceEvent evt) =>
            _invocation.Invoke(() => _target.Value.Record(evt));
    }
}
