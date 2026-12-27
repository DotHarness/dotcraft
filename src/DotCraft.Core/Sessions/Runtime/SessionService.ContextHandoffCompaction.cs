using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed record ContextHandoff(
        ProviderHistorySnapshot Window,
        EffectiveModelRuntime Source,
        IProviderHistorySessionFactory Factory,
        CompactionPipeline Pipeline,
        ContextHandoffRetry Retry);

    private async Task<ProviderHistorySnapshot?> ResolveContextHandoffWindowAsync(
        SessionThread thread,
        SessionTurn turn,
        EffectiveModelRuntime current,
        CancellationToken ct)
    {
        if (thread.Ephemeral || !SupportsServerManagedProviderHistory(thread))
            return null;

        ProviderHistorySnapshot snapshot;
        try
        {
            snapshot = await persistence.LoadResidentProviderHistoryAsync(
                    thread,
                    GetOrCreateResponsesContextWindow(thread.Id).CurrentWindowId,
                    ct)
                .ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger?.LogDebug(ex, "Skipping context handoff for thread {ThreadId}", thread.Id);
            return null;
        }
        if (!snapshot.IsNativeCompacted || snapshot.Origin is not { } origin)
            return null;

        if (string.Equals(origin.ProviderId, current.ProviderId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(origin.Protocol, current.Protocol, StringComparison.Ordinal))
            return null;

        var last = ResolveNewestTerminalTurn(thread);
        if (last is null || last.Id == snapshot.CoveredThroughTurnId)
            return snapshot;

        if (!IsPreSamplingFailedTurn(last))
            return null;

        var pending = await TryGetPreSamplingFailedTurnsAfterAsync(
            thread, turn.Id, snapshot.CoveredThroughTurnId, thread.Turns.Where(ThreadWorkingSet.IsTerminal).ToArray(), ct);
        return pending is null ? null : snapshot;
    }

    private ContextHandoff? PrepareContextHandoff(ThreadRuntime runtime, ProviderHistorySnapshot window)
    {
        var thread = runtime.Thread;
        var origin = window.Origin!;
        var last = ResolveNewestTerminalTurn(thread);
        var sourceRejected = last?.Status == TurnStatus.Failed
            && string.Equals(last.SampledModel?.Identity.ProviderId, origin.ProviderId, StringComparison.OrdinalIgnoreCase)
            && (last.ProviderError == ProviderFailureKinds.ToWireName(ProviderFailureKind.UsageLimitExceeded)
                || last.ProviderError == ProviderFailureKinds.ToWireName(ProviderFailureKind.Unauthorized));

        var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var retry = runtime.GetHandoffRetry(window.ContextWindowId, sourceRejected);
        if (!retry.CanAttempt(config.Compaction.MaxConsecutiveFailures))
            return null;

        var registry = agentFactory.RuntimeContext.ChatClientRegistry;
        try
        {
            var previous = registry.ResolveMainRuntime(config, origin.ProviderId, origin.Model);
            if (!string.Equals(previous.ProviderId, origin.ProviderId, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(previous.Protocol, origin.Protocol, StringComparison.Ordinal)
                || registry.GetProviderService<IProviderHistorySessionFactory>(previous) is not { } factory)
                return null;

            var pipeline = agentFactory.GetCompactionPipeline(
                thread.Id, config, previous, thread.Configuration?.AutoCompactWindow);
            return new ContextHandoff(window, previous, factory, pipeline, retry);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger?.LogDebug(ex, "Previous provider unavailable for thread {ThreadId}", thread.Id);
            return null;
        }
    }

    private async Task<CompactionExecutionResult> RunContextHandoffAsync(
        SessionThread thread,
        SessionTurn turn,
        ContextHandoff handoff,
        IReadOnlyList<AITool>? tools,
        CompactionThreshold before,
        CancellationToken ct)
    {
        var (summary, failureReason) = await TrySummarizeContextHandoffWindowAsync(thread, turn, handoff, tools, ct)
            .ConfigureAwait(false);
        var tokensBefore = (int)Math.Min(int.MaxValue, before.Tokens);
        if (summary is null)
        {
            return new CompactionExecutionResult(
                new CompactionStatus(
                    CompactionOutcome.Failed,
                    tokensBefore,
                    tokensBefore,
                    before,
                    before,
                    FailureReason: failureReason),
                CompactionBackendIds.ContextHandoff,
                Replacement: null);
        }

        List<ChatMessage> replacement = [CompactionSummaryMessage.Create(summary)];
        if (handoff.Window.CoveredThroughTurnId is { } coveredTurnId)
        {
            replacement.AddRange(await persistence.LoadModelHistoryAfterTurnAsync(thread, coveredTurnId, turn.Id, ct)
                .ConfigureAwait(false));
        }

        var after = MessageTokenEstimator.Estimate(replacement);
        return new CompactionExecutionResult(
            new CompactionStatus(
                CompactionOutcome.Partial,
                tokensBefore,
                after,
                before,
                before),
            CompactionBackendIds.ContextHandoff,
            new CompactionReplacement.Neutral(replacement));
    }

    private async Task<(string? Summary, string? FailureReason)> TrySummarizeContextHandoffWindowAsync(
        SessionThread thread,
        SessionTurn turn,
        ContextHandoff handoff,
        IReadOnlyList<AITool>? tools,
        CancellationToken ct)
    {
        var (window, previous, factory, pipeline, retry) = handoff;
        try
        {
            var identity = ThreadConversationIdentity.Create(
                thread, turn, window.ContextWindowId, ProviderRequestKind.Turn);
            var history = factory.CreateSession(
                previous, identity, ToOpaqueHistory(previous, identity, window), coveredMessages: [], sink: null);
            using var scope = ProviderRequestContextScope.Push(
                new ProviderRequestContext(identity, history, Diagnostics: traceCollector));
            var (summary, reason, failure) = await pipeline.SummarizeProviderWindowAsync(tools, thread.Id, ct)
                .ConfigureAwait(false);
            retry.RecordHandoff(summary is not null, failure);
            return (summary, reason);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger?.LogDebug(ex, "The previous runtime of thread {ThreadId} could not summarize its window", thread.Id);
            return (null, "provider_unavailable");
        }
    }
}
