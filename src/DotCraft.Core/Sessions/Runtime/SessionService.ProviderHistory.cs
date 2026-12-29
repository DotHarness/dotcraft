using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private ResponsesContextWindowRecord GetOrCreateResponsesContextWindow(string threadId)
    {
        try
        {
            return persistence.GetOrCreateResponsesContextWindow(threadId);
        }
        catch (Exception ex)
        {
            logger?.LogDebug(ex, "Falling back to a transient provider context window for thread {ThreadId}", threadId);
            return ResponsesContextWindowRecord.Transient(threadId);
        }
    }

    private void TryAdvanceResponsesContextWindowAfterReplacement(string threadId)
    {
        try
        {
            var record = persistence.AdvanceResponsesContextWindow(threadId);
            var context = ProviderRequestContextScope.Current?.ConversationState;
            if (context != null
                && string.Equals(
                    context.Identity.CurrentThreadId,
                    threadId,
                    StringComparison.Ordinal))
            {
                context.AdvanceContextWindow(record.CurrentWindowId);
            }
        }
        catch (Exception ex)
        {
            logger?.LogDebug(ex, "Failed to advance provider context window for thread {ThreadId}", threadId);
        }
    }

    private void TryReconcileResponsesContextWindow(string threadId, string committedWindowId)
    {
        try
        {
            var record = persistence.ReconcileResponsesContextWindow(threadId, committedWindowId);
            var context = ProviderRequestContextScope.Current?.ConversationState;
            if (context != null
                && string.Equals(
                    context.Identity.CurrentThreadId,
                    threadId,
                    StringComparison.Ordinal))
            {
                context.AdvanceContextWindow(record.CurrentWindowId);
            }
        }
        catch (Exception ex)
        {
            logger?.LogDebug(
                ex,
                "Failed to reconcile provider context window for thread {ThreadId}",
                threadId);
        }
    }

    private static bool SupportsServerManagedProviderHistory(SessionThread thread) =>
        thread.HistoryMode == HistoryMode.Server
        && thread.ProviderHistorySchemaVersion == ProviderHistorySchema.CurrentSchemaVersion;

    private sealed record NativeCompactedTurnBaseline(
        ProviderHistorySnapshot Snapshot,
        List<ChatMessage> UncoveredTail);

    private async Task<NativeCompactedTurnBaseline?> TryLoadNativeCompactedTurnBaselineAsync(
        SessionThread thread,
        string? excludedTurnId,
        EffectiveModelRuntime? runtime,
        CancellationToken ct)
    {
        if (thread.Ephemeral
            || runtime is not { IsOpenAIResponses: true }
            || !SupportsServerManagedProviderHistory(thread)
            || thread.Source.SubAgent is not null
            || CacheSharingFork.PurposeOf(thread) == ThreadForkPurpose.SideChat)
        {
            return null;
        }

        var windowId = GetOrCreateResponsesContextWindow(thread.Id).CurrentWindowId;
        var snapshot = await persistence.LoadResidentProviderHistoryAsync(thread, windowId, ct)
            .ConfigureAwait(false);

        if (!snapshot.IsNativeCompacted
            || snapshot.Entries.Count == 0
            || snapshot.Origin is not { } origin
            || !string.Equals(origin.ProviderId, runtime.ProviderId, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(origin.Protocol, runtime.Protocol, StringComparison.Ordinal))
        {
            return null;
        }

        var opaque = ToOpaqueHistory(
            runtime,
            ThreadConversationIdentity.Create(thread, null, windowId, ProviderRequestKind.Turn),
            snapshot);
        var (canReuse, uncoveredTail) = await TryResolvePendingPreSamplingTailAsync(
                thread,
                excludedTurnId,
                opaque,
                ct)
            .ConfigureAwait(false);
        if (!canReuse)
            return null;

        await RestoreWorldStateBaselineAsync(thread, ct).ConfigureAwait(false);
        return _runtimeRegistry.TryGetRuntime(thread.Id, out var threadRuntime)
            && threadRuntime.WorldStateBaseline is not null
                ? new NativeCompactedTurnBaseline(snapshot, [.. uncoveredTail])
                : null;
    }

    private async Task<IProviderConversationHistory?> CreateResponsesProviderHistoryContextAsync(
        SessionThread thread,
        SessionTurn? turn,
        List<ChatMessage> session,
        CancellationToken ct,
        string? coveredThroughTurnIdOverride = null,
        string? forceReplacementReason = null,
        EffectiveModelRuntime? modelRuntime = null,
        ProviderHistorySnapshot? preloadedNativeCompactedSnapshot = null)
    {
        if (!SupportsServerManagedProviderHistory(thread))
            return null;
        var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var runtime = modelRuntime ?? agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
            currentConfig,
            thread.Configuration?.ProviderId,
            thread.Configuration?.Model);
        if (!runtime.IsOpenAIResponses)
            return null;

        if (!TrySnapshotInMemoryHistory(session, out var baselineHistory))
            baselineHistory = [];

        var activeIdentity = ProviderRequestContextScope.Current?.CurrentIdentity
            ?? throw new InvalidOperationException(
                "Responses provider history requires an active conversation identity.");
        var snapshot = thread.Ephemeral
            ? _runtimeRegistry.TryGetRuntime(thread.Id, out var ephemeralRuntime)
              && ephemeralRuntime.ResponsesProviderHistorySnapshot is { } inMemorySnapshot
                ? inMemorySnapshot
                : CreateEmptyOpaqueHistory(runtime, activeIdentity)
            : ToOpaqueHistory(
                runtime,
                activeIdentity,
                preloadedNativeCompactedSnapshot ?? await persistence.LoadResidentProviderHistoryAsync(
                        thread,
                        activeIdentity.ContextWindowId,
                        ct)
                    .ConfigureAwait(false));
        if (!string.Equals(
                snapshot.Identity.ContextWindowId,
                activeIdentity.ContextWindowId,
                StringComparison.Ordinal))
        {
            TryReconcileResponsesContextWindow(thread.Id, snapshot.Identity.ContextWindowId);
            activeIdentity = ProviderRequestContextScope.Current?.CurrentIdentity
                ?? activeIdentity with { ContextWindowId = snapshot.Identity.ContextWindowId };
        }
        if (snapshot.Items.Count == 0 && snapshot.CoveredThroughTurnId is null)
            snapshot = CreateEmptyOpaqueHistory(runtime, activeIdentity);
        var originChanged = !string.Equals(snapshot.Identity.ProviderId, runtime.ProviderId, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(snapshot.Identity.Protocol, runtime.Protocol, StringComparison.Ordinal);
        if (!originChanged && !string.Equals(snapshot.Identity.Model, runtime.Model, StringComparison.Ordinal))
            snapshot = snapshot with { Identity = snapshot.Identity with { Model = runtime.Model } };

        var coveredBaseline = baselineHistory;
        var requiresReplacement = originChanged || !string.IsNullOrWhiteSpace(forceReplacementReason);
        if (!requiresReplacement)
        {
            if (preloadedNativeCompactedSnapshot is not null)
            {
                coveredBaseline = [];
            }
            else
            {
                var resolvedBaseline = await ResolveCoveredBaselineForSnapshotAsync(
                        thread,
                        turn?.Id,
                        snapshot,
                        baselineHistory,
                        ct)
                    .ConfigureAwait(false);
                if (resolvedBaseline is null)
                    requiresReplacement = true;
                else
                    coveredBaseline = resolvedBaseline;
            }
        }
        if (requiresReplacement)
        {
            TryAdvanceResponsesContextWindowAfterReplacement(thread.Id);
            activeIdentity = ProviderRequestContextScope.Current?.CurrentIdentity ?? activeIdentity;
            snapshot = CreateEmptyOpaqueHistory(runtime, activeIdentity);
            coveredBaseline = baselineHistory;
        }

        var providerIdentity = string.IsNullOrWhiteSpace(coveredThroughTurnIdOverride)
            ? activeIdentity
            : activeIdentity with { TurnId = coveredThroughTurnIdOverride };
        var factory = agentFactory.RuntimeContext.ChatClientRegistry
            .GetProviderService<IProviderHistorySessionFactory>(runtime);
        if (factory == null)
            return null;
        var context = factory.CreateSession(
            runtime,
            providerIdentity,
            snapshot,
            coveredBaseline,
            thread.Ephemeral ? null : new SessionProviderHistorySink(persistence));

        if (requiresReplacement)
        {
            await context.HistoryReplacedAsync(
                    baselineHistory,
                    options: null,
                    forceReplacementReason ?? (originChanged ? "model_change" : "protocol_return"),
                    ct,
                    coveredThroughTurnIdOverride ?? ResolveNewestTerminalTurn(thread)?.Id)
                .ConfigureAwait(false);
        }

        return context;
    }

    private async Task<(bool CanReuse, IReadOnlyList<ChatMessage> UncoveredTail)> TryResolvePendingPreSamplingTailAsync(
        SessionThread thread,
        string? excludedTurnId,
        OpaqueProviderHistorySnapshot snapshot,
        CancellationToken ct)
    {
        var orderedTerminalTurns = thread.Turns
            .Where(candidate =>
                (excludedTurnId is null || !string.Equals(candidate.Id, excludedTurnId, StringComparison.Ordinal))
                && candidate.Status is TurnStatus.Completed or TurnStatus.Failed or TurnStatus.Cancelled)
            .OrderBy(candidate => candidate.StartedAt)
            .ThenBy(candidate => candidate.Id, StringComparer.Ordinal)
            .ToList();
        var previousTurn = orderedTerminalTurns.LastOrDefault();
        if (previousTurn is null
            || string.Equals(snapshot.CoveredThroughTurnId, previousTurn.Id, StringComparison.Ordinal))
        {
            return (true, []);
        }

        if (snapshot.Items.Count == 0)
            return (false, []);

        var uncoveredTurns = await TryGetPreSamplingFailedTurnsAfterAsync(
                thread,
                excludedTurnId,
                snapshot.CoveredThroughTurnId,
                orderedTerminalTurns,
                ct)
            .ConfigureAwait(false);
        if (uncoveredTurns is null)
            return (false, []);

        IReadOnlyList<ChatMessage> uncoveredTail = thread.Ephemeral
            ? uncoveredTurns.SelectMany(turn => ThreadStore.BuildModelVisibleHistoryFromTurn(turn, Persistence.BlobStore)).ToList()
            : await persistence.LoadModelHistoryAfterTurnAsync(
                    thread,
                    snapshot.CoveredThroughTurnId!,
                    excludedTurnId,
                    ct)
                .ConfigureAwait(false);
        return (true, uncoveredTail);
    }

    private async Task<IReadOnlyList<ChatMessage>?> ResolveCoveredBaselineForSnapshotAsync(
        SessionThread thread,
        string? excludedTurnId,
        OpaqueProviderHistorySnapshot snapshot,
        IReadOnlyList<ChatMessage> baselineHistory,
        CancellationToken ct,
        ProviderMessageOrigin? sanitizeTargetOrigin = null)
    {
        var (canReuse, uncoveredTail) = await TryResolvePendingPreSamplingTailAsync(
                thread,
                excludedTurnId,
                snapshot,
                ct)
            .ConfigureAwait(false);
        if (!canReuse)
            return null;
        if (uncoveredTail.Count == 0)
            return baselineHistory;

        if (sanitizeTargetOrigin is not null)
            uncoveredTail = PrepareProviderVisibleHistory(uncoveredTail, sanitizeTargetOrigin);

        return TryTrimCoveredBaseline(baselineHistory, uncoveredTail, out var trimmedBaseline)
            ? trimmedBaseline
            : null;
    }

    private async Task<List<SessionTurn>?> TryGetPreSamplingFailedTurnsAfterAsync(
        SessionThread thread,
        string? excludedTurnId,
        string? coveredThroughTurnId,
        IReadOnlyList<SessionTurn> residentTerminalTurns,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(coveredThroughTurnId))
            return null;

        IReadOnlyList<SessionTurn> candidateTurns;
        var coveredIndex = -1;
        for (var i = 0; i < residentTerminalTurns.Count; i++)
        {
            if (string.Equals(residentTerminalTurns[i].Id, coveredThroughTurnId, StringComparison.Ordinal))
            {
                coveredIndex = i;
                break;
            }
        }

        if (coveredIndex >= 0)
        {
            if (coveredIndex >= residentTerminalTurns.Count - 1)
                return null;
            candidateTurns = residentTerminalTurns.Skip(coveredIndex + 1).ToList();
        }
        else if (!thread.Ephemeral && thread.OmittedTurnCount > 0)
        {
            var visibleTurnIds = await persistence.ReadVisibleTurnIdsAsync(thread, ct).ConfigureAwait(false);
            var visibleIndex = -1;
            for (var i = 0; i < visibleTurnIds.Count; i++)
            {
                if (string.Equals(visibleTurnIds[i], coveredThroughTurnId, StringComparison.Ordinal))
                {
                    visibleIndex = i;
                    break;
                }
            }

            if (visibleIndex < 0 || visibleIndex >= visibleTurnIds.Count - 1)
                return null;

            var afterIds = visibleTurnIds
                .Skip(visibleIndex + 1)
                .Where(id => excludedTurnId is null || !string.Equals(id, excludedTurnId, StringComparison.Ordinal))
                .ToList();
            if (afterIds.Count == 0)
                return null;

            var loadedTurns = await persistence.ReadVisibleTurnsAsync(thread, afterIds, ct).ConfigureAwait(false);
            var byId = loadedTurns.ToDictionary(static turn => turn.Id, StringComparer.Ordinal);
            var orderedAfter = new List<SessionTurn>(afterIds.Count);
            foreach (var id in afterIds)
            {
                if (!byId.TryGetValue(id, out var loadedTurn))
                    return null;
                orderedAfter.Add(loadedTurn);
            }

            candidateTurns = orderedAfter;
        }
        else
        {
            return null;
        }

        if (candidateTurns.Count == 0)
            return null;

        var uncoveredTurns = new List<SessionTurn>(candidateTurns.Count);
        foreach (var candidate in candidateTurns)
        {
            if (!IsPreSamplingFailedTurn(candidate))
                return null;
            uncoveredTurns.Add(candidate);
        }

        return uncoveredTurns;
    }

    private static bool IsPreSamplingFailedTurn(SessionTurn turn)
    {
        if (turn.Status is not (TurnStatus.Failed or TurnStatus.Cancelled))
            return false;
        if (turn.TokenUsage is { InputTokens: > 0 } or { OutputTokens: > 0 })
            return false;

        foreach (var item in turn.Items)
        {
            if (item.Type is ItemType.UserMessage or ItemType.Error
                || item is { Type: ItemType.SystemNotice, Payload: SystemNoticePayload { Kind: "compacted", Trigger: "auto" } })
                continue;

            return false;
        }

        return true;
    }

    private static bool TryTrimCoveredBaseline(
        IReadOnlyList<ChatMessage> baselineHistory,
        IReadOnlyList<ChatMessage> uncoveredTail,
        out IReadOnlyList<ChatMessage> trimmedBaseline)
    {
        if (uncoveredTail.Count == 0)
        {
            trimmedBaseline = baselineHistory;
            return true;
        }

        if (uncoveredTail.Count > baselineHistory.Count)
        {
            trimmedBaseline = [];
            return false;
        }

        var prefixCount = baselineHistory.Count - uncoveredTail.Count;
        for (var i = 0; i < uncoveredTail.Count; i++)
        {
            if (!ChatMessagesEquivalent(baselineHistory[prefixCount + i], uncoveredTail[i]))
            {
                trimmedBaseline = [];
                return false;
            }
        }

        trimmedBaseline = baselineHistory.Take(prefixCount).ToArray();
        return true;
    }

    private ThreadContextCarrier ResolveThreadContextCarrier(SessionThread thread, EffectiveModelRuntime? modelRuntime = null)
    {
        var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var runtime = modelRuntime ?? agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
            currentConfig,
            thread.Configuration?.ProviderId,
            thread.Configuration?.Model);
        return ThreadContextItems.ResolveCarrier(runtime.IsOpenAIResponses);
    }

    private async Task TryReplaceResponsesProviderHistoryAsync(
        SessionThread thread,
        List<ChatMessage> session,
        string reason,
        CancellationToken ct)
    {
        if (thread.ProviderHistorySchemaVersion != ProviderHistorySchema.CurrentSchemaVersion
            || thread.Ephemeral)
        {
            return;
        }

        var currentConfig = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var runtime = agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
            currentConfig,
            thread.Configuration?.ProviderId,
            thread.Configuration?.Model);
        if (!runtime.IsOpenAIResponses
            || !TrySnapshotInMemoryHistory(session, out var replacementHistory))
        {
            return;
        }

        var coveredTurn = ResolveNewestTerminalTurn(thread);
        var identity = ThreadConversationIdentity.Create(
            thread,
            coveredTurn,
            GetOrCreateResponsesContextWindow(thread.Id).CurrentWindowId,
            ProviderRequestKind.Compaction);
        var factory = agentFactory.RuntimeContext.ChatClientRegistry
            .GetProviderService<IProviderHistorySessionFactory>(runtime);
        if (factory == null)
            return;
        var context = factory.CreateSession(
            runtime,
            identity,
            CreateEmptyOpaqueHistory(runtime, identity),
            coveredMessages: [],
            new SessionProviderHistorySink(persistence));
        await context.HistoryReplacedAsync(
            replacementHistory,
            options: null,
            reason,
            ct).ConfigureAwait(false);
    }

    private static OpaqueProviderHistorySnapshot CreateEmptyOpaqueHistory(
        EffectiveModelRuntime runtime,
        ProviderConversationIdentity identity) =>
        new(
            new ProviderHistoryIdentity(
                runtime.ProviderId,
                runtime.Protocol,
                ProviderHistorySchema.CurrentSchemaVersion,
                identity.CurrentThreadId,
                identity.TurnId,
                identity.ContextWindowId,
                identity.ContextWindowId) { Model = runtime.Model },
            [],
            CoveredThroughTurnId: null);

    private static OpaqueProviderHistorySnapshot ToOpaqueHistory(
        EffectiveModelRuntime runtime,
        ProviderConversationIdentity identity,
        ProviderHistorySnapshot snapshot) =>
        new(
            new ProviderHistoryIdentity(
                snapshot.Origin?.ProviderId ?? string.Empty,
                snapshot.Origin?.Protocol ?? runtime.Protocol,
                ProviderHistorySchema.CurrentSchemaVersion,
                identity.CurrentThreadId,
                identity.TurnId,
                snapshot.GenerationId,
                snapshot.ContextWindowId) { Model = snapshot.Origin?.Model },
            snapshot.Entries
                .Select(static entry => new ProviderHistoryItem(entry.EntryId, entry.Item.Clone()))
                .ToArray(),
            snapshot.CoveredThroughTurnId,
            snapshot.IsNativeCompacted);
}
