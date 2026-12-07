using DotCraft.Configuration;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private async Task<CompactionCoordinator?> ResolvePreviousModelCompactionCoordinatorAsync(
        SessionThread thread,
        SessionTurn turn,
        EffectiveModelRuntime current,
        CompactionPipeline? currentPipeline,
        CancellationToken ct)
    {
        var previous = await ReadPreviousSampledModelAsync(thread, turn, ct).ConfigureAwait(false);
        if (previous is null
            || !string.Equals(previous.ProviderId, current.ProviderId, StringComparison.OrdinalIgnoreCase)
            || string.Equals(previous.Model, current.Model, StringComparison.Ordinal))
        {
            return null;
        }

        var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        EffectiveModelRuntime previousRuntime;
        try
        {
            previousRuntime = agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
                config, previous.ProviderId, previous.Model);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger?.LogDebug(ex, "The previous model of thread {ThreadId} is no longer available", thread.Id);
            return null;
        }

        if (!string.Equals(previousRuntime.ProviderId, current.ProviderId, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(previousRuntime.Protocol, current.Protocol, StringComparison.Ordinal)
            || !string.Equals(previousRuntime.Model, previous.Model, StringComparison.Ordinal))
        {
            return null;
        }

        currentPipeline ??= agentFactory.GetCompactionPipeline(
            thread.Id, config, current, thread.Configuration?.AutoCompactWindow);
        var previousPipeline = agentFactory.GetCompactionPipeline(thread.Id, config, previousRuntime);
        return previousPipeline.EffectiveContextWindow > currentPipeline.EffectiveContextWindow
            ? GetCompactionCoordinatorForThread(thread, previousRuntime, previousPipeline)
            : null;
    }

    private async Task<CompactionExecutionResult?> TryCompactWithPreviousModelAsync(
        CompactionCoordinator? previous,
        CompactionCoordinator current,
        CompactionExecutionRequest request,
        CancellationToken ct)
    {
        if (previous is null)
            return null;

        try
        {
            var result = await previous.ExecuteAsync(
                request with { ThresholdEvaluator = current.EvaluateThreshold },
                ct).ConfigureAwait(false);
            if (result.Status.Outcome is CompactionOutcome.Micro or CompactionOutcome.Partial)
                return result;

            logger?.LogWarning(
                "Previous-model compaction for thread {ThreadId} ended {Outcome} ({Reason}); compacting with the current model",
                request.ThreadId,
                result.Status.Outcome,
                result.Status.FailureReason);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger?.LogWarning(
                ex,
                "Previous-model compaction failed for thread {ThreadId}; compacting with the current model",
                request.ThreadId);
        }

        return null;
    }
}
