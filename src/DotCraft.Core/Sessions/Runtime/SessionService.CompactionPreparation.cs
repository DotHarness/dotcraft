using DotCraft.Configuration;
using DotCraft.Context.Compaction;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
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
        return new CompactionPreparation(owner, pipeline, resolved,
            () => GetCompactionCoordinatorForThread(thread, resolved, pipeline), Eligible,
            configuration.ProviderId, configuration.Mode ?? "agent");
    }

    private CompactionPrecomputer GetPrecomputer(ThreadRuntime runtime) =>
        runtime.Precomputer ??= new CompactionPrecomputer(
            runtime.Thread.Id, runtime.Thread.Ephemeral ? null : persistence.PrecomputedCompactions, logger, _appConfigMonitor);
}
