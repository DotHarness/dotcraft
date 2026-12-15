using DotCraft.Configuration;
using DotCraft.Context.Compaction;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    internal TimeProvider IdleCompactionClock { get; set; } = TimeProvider.System;

    private CompactionPreparation? CreateCompactionPreparation(
        ThreadRuntime runtime, CompactionPipeline? pipeline, EffectiveModelRuntime? model,
        ThreadConfiguration configuration, string? trigger)
    {
        var thread = runtime.Thread;
        if (pipeline is null || thread.HistoryMode != HistoryMode.Server || trigger == "automation" ||
            ThreadUsageFeature.Of(thread) != ThreadUsageFeature.Chat)
            return null;

        var owner = GetPrecomputer(runtime);
        bool Eligible() => pipeline.PrecomputeEnabled && hookRunner?.HasPreCompactHooks != true &&
            (_appConfigMonitor?.Current.Compaction is null or { PrecomputeCompactionEnabled: true, AutoCompactEnabled: true });
        if (!Eligible())
        {
            owner.Invalidate("disabled");
            return null;
        }

        var resolved = model ?? ResolveForkModel(thread);
        bool IdleEnabled()
        {
            var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
            return resolved.Protocol == ModelProviderProtocols.AnthropicMessages &&
                config.Compaction.IdleCompactionEnabled && config.PromptCaching.Ttl?.Trim() == "1h" &&
                config.PromptCaching.ShouldApply(resolved.Model) && pipeline.CanPrepareLocal(thread.Id);
        }

        return new CompactionPreparation(owner, pipeline, resolved,
            () => GetCompactionCoordinatorForThread(thread, resolved, pipeline), Eligible,
            configuration.ProviderId, configuration.Mode ?? "agent", IdleEnabled,
            snapshot => ReferenceEquals(runtime.LastPromptRequest, snapshot) && runtime.Maintenance is null &&
                runtime.Turns.IsEmpty && !runtime.GoalContinuationStarting && !HasPendingQueuedInput(thread) &&
                thread.Status != ThreadStatus.Archived && !HasBackgroundWork(thread.Id) &&
                thread.Configuration is { } current && SameTurnModelSettings(configuration, current) &&
                configuration.Mode == current.Mode &&
                GetCompactionPipelineForThread(thread.Id, thread).PrecomputeSettings == pipeline.PrecomputeSettings);
    }

    private CompactionPrecomputer GetPrecomputer(ThreadRuntime runtime) =>
        runtime.Precomputer ??= new CompactionPrecomputer(
            runtime.Thread.Id, runtime.Thread.Ephemeral ? null : persistence.PrecomputedCompactions, logger, _appConfigMonitor, IdleCompactionClock);
}
