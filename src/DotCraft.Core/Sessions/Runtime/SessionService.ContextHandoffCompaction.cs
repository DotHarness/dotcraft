using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private const string ContextHandoffBackendId = "context_handoff";

    private async Task<ProviderHistorySnapshot?> ResolveContextHandoffWindowAsync(
        SessionThread thread,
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

        return string.Equals(origin.ProviderId, current.ProviderId, StringComparison.OrdinalIgnoreCase)
               && string.Equals(origin.Protocol, current.Protocol, StringComparison.Ordinal)
            ? null
            : snapshot;
    }

    private async Task<CompactionExecutionResult> RunContextHandoffAsync(
        SessionThread thread,
        SessionTurn turn,
        ProviderHistorySnapshot window,
        IReadOnlyList<AITool>? tools,
        CompactionThreshold before,
        CancellationToken ct)
    {
        var (summary, failureReason) = await TrySummarizeContextHandoffWindowAsync(thread, turn, window, tools, ct)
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
                ContextHandoffBackendId,
                Replacement: null);
        }

        List<ChatMessage> replacement = [CompactionSummaryMessage.Create(summary)];
        if (window.CoveredThroughTurnId is { } coveredTurnId)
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
            ContextHandoffBackendId,
            new CompactionReplacement.Neutral(replacement));
    }

    private async Task<(string? Summary, string? FailureReason)> TrySummarizeContextHandoffWindowAsync(
        SessionThread thread,
        SessionTurn turn,
        ProviderHistorySnapshot window,
        IReadOnlyList<AITool>? tools,
        CancellationToken ct)
    {
        var origin = window.Origin!;
        var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var registry = agentFactory.RuntimeContext.ChatClientRegistry;
        try
        {
            var previous = registry.ResolveMainRuntime(config, origin.ProviderId, origin.Model);
            var factory = string.Equals(previous.ProviderId, origin.ProviderId, StringComparison.OrdinalIgnoreCase)
                          && string.Equals(previous.Protocol, origin.Protocol, StringComparison.Ordinal)
                ? registry.GetProviderService<IProviderHistorySessionFactory>(previous)
                : null;
            if (factory is null)
                return (null, "provider_unavailable");

            var identity = ThreadConversationIdentity.Create(
                thread, turn, window.ContextWindowId, ProviderRequestKind.Turn);
            var history = factory.CreateSession(
                previous, identity, ToOpaqueHistory(previous, identity, window), coveredMessages: [], sink: null);
            using var scope = ProviderRequestContextScope.Push(
                new ProviderRequestContext(identity, history, Diagnostics: traceCollector));
            var attempt = await agentFactory.GetCompactionPipeline(thread.Id, config, previous)
                .SummarizeProviderWindowAsync(tools, thread.Id, ct)
                .ConfigureAwait(false);
            return attempt.Result is { } result
                ? (result.FormattedSummary, null)
                : (null, attempt.Reason ?? "summary_unavailable");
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
