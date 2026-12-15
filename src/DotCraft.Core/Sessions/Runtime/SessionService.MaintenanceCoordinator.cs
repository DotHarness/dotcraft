using System.Diagnostics;
using DotCraft.Agents;
using DotCraft.Core.Telemetry;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using DotCraft.Hooks;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using DotCraft.Sessions.Wire;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed class MaintenanceCoordinator(SessionService owner)
    {
        public Task<ThreadCompactResult> StartCompact(string threadId, CancellationToken ct)
        {
            var thread = GetLoadedThreadForAdmission(threadId);
            if (thread.Status != ThreadStatus.Active)
                throw new InvalidOperationException($"Thread '{threadId}' is not Active (current status: {thread.Status}). Cannot compact context.");
            if (thread.Composition?.InheritPrompt == false)
                throw new InvalidOperationException($"Explicitly composed Thread '{threadId}' does not support context compaction.");
            if (thread.HistoryMode != HistoryMode.Server)
                throw new InvalidOperationException($"Thread '{threadId}' uses client-managed history and cannot be compacted by Session Core.");
            if (thread.TurnCount == 0)
                throw new InvalidOperationException($"Thread '{threadId}' has no history to compact.");
            if (thread.Turns.Any(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput))
                throw new InvalidOperationException($"Thread '{threadId}' has a running Turn. Wait for it to complete or cancel it first.");
            ThrowIfThreadMaintenanceActive(threadId);

            var maintenance = RegisterCompactingMaintenance(threadId);
            var parentActivityContext = ModelCallTelemetry.TurnParent
                ?? Activity.Current?.Context;
            return RunIsolated(async () =>
            {
                ModelCallTelemetry.TurnParent = parentActivityContext;
                try
                {
                    return await CompactAsync(threadId, maintenance, ct).ConfigureAwait(false);
                }
                catch
                {
                    await maintenance.CompleteAsync().ConfigureAwait(false);
                    throw;
                }
            });
        }

        private async Task<ThreadCompactResult> CompactAsync(
            string threadId,
            ThreadMaintenanceRegistration maintenance,
            CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);

            using var gateLock = await owner.Gate.AcquireAsync(threadId, ct);
            thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (thread.Turns.Any(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput))
                throw new InvalidOperationException($"Thread '{threadId}' has a running Turn. Wait for it to complete or cancel it first.");

            async Task<ThreadCompactResult> FinishAsync(ThreadCompactResult result)
            {
                await maintenance.CompleteAsync().ConfigureAwait(false);
                return result;
            }

            using var linkedMaintenanceCts = CancellationTokenSource.CreateLinkedTokenSource(ct, maintenance.Token);
            var maintenanceCt = linkedMaintenanceCts.Token;

            try
            {
                await owner.EnsurePerThreadAgentIfMissingAsync(threadId, thread, maintenanceCt);
                var agent = owner.GetThreadAgentOrDefault(threadId);
                var (session, _) = await owner.LoadServerModelHistoryAsync(thread, excludedTurnId: null, maintenanceCt);
                var coordinator = GetCompactionCoordinatorForThread(thread);
                var targetOrigin = owner.TryResolveProviderMessageOrigin(thread);
                var historyForEstimate = PrepareProviderVisibleHistory(
                    await SnapshotSessionHistoryAsync(session, thread, maintenanceCt),
                    targetOrigin).ToList();
                var tokenTracker = owner.AgentFactory.GetOrCreateTokenTracker(threadId);
                var manualPromptSnapshot = owner.TryPrepareManualPromptRequestSnapshot(
                    threadId,
                    historyForEstimate,
                    estimatedInputTokens: null);
                var preparedEstimate = owner.PrepareContextTokenEstimate(
                    threadId,
                    historyForEstimate,
                    tokenTracker.LastRequestContextTokens,
                    manualPromptSnapshot,
                    targetOrigin);
                historyForEstimate = preparedEstimate.History.ToList();
                manualPromptSnapshot = preparedEstimate.RequestSnapshot;
                var usageEstimate = preparedEstimate.Estimate;
                var before = (int)Math.Min(int.MaxValue, usageEstimate.Tokens);
                if (manualPromptSnapshot is not null)
                    manualPromptSnapshot = manualPromptSnapshot with { EstimatedInputTokens = before };
                var fallbackTools = manualPromptSnapshot?.Tools is { Count: > 0 }
                    ? null
                    : await RebuildCurrentThreadToolsForCompactionAsync(thread, maintenanceCt);
                var beforeThreshold = coordinator.EvaluateThreshold(before);
                var beforeUsage = owner.CreateContextUsageSnapshot(
                    threadId,
                    before,
                    usageEstimate.Source,
                    usageEstimate.IsEstimate);
                var broker = owner.GetOrCreateBroker(threadId);
                var coveredTurnId = (await FindLastCompletedTurnAsync(thread, maintenanceCt))?.Id;
                var preCompactHook = await owner.RunCompactionHookAsync(
                    HookEvent.PreCompact,
                    thread,
                    coveredTurnId,
                    "manual",
                    beforeThreshold,
                    thresholdAfter: null,
                    beforeUsage,
                    outcome: null,
                    maintenanceCt);
                if (preCompactHook.Blocked)
                {
                    var message = BuildHookBlockedMessage("Context compaction", preCompactHook);
                    broker.PublishSystemEvent(
                        "compactFailed",
                        message: message,
                        percentLeft: beforeThreshold.PercentLeft,
                        tokenCount: beforeThreshold.Tokens,
                        contextUsage: beforeUsage);
                    return await FinishAsync(new ThreadCompactResult
                    {
                        Outcome = "failed",
                        Message = message,
                        ContextUsage = beforeUsage
                    });
                }

                broker.PublishSystemEvent(
                    "compacting",
                    percentLeft: beforeThreshold.PercentLeft,
                    tokenCount: beforeThreshold.Tokens);

                CompactionExecutionResult compactExecution;
                CompactionStatus status;
                var installedProviderNative = false;
                List<ChatMessage>? pendingNeutralReplacement = null;
                WorldStateTurnUpdate? compactionContext = null;
                try
                {
                    var manualCoveredTurn = ResolveNewestTerminalTurn(thread);
                    var providerIdentity = ThreadConversationIdentity.Create(
                        thread,
                        turn: null,
                        owner.GetOrCreateResponsesContextWindow(threadId).CurrentWindowId,
                        ProviderRequestKind.Compaction);
                    var providerState = new ProviderConversationState(providerIdentity);
                    using var codexResponsesScope = ProviderRequestContextScope.Push(
                        new ProviderRequestContext(providerIdentity, ConversationState: providerState));
                    var providerHistory = await owner.CreateResponsesProviderHistoryContextAsync(
                        thread,
                        turn: null,
                        session,
                        maintenanceCt,
                        manualCoveredTurn?.Id);
                    using var providerHistoryScope = providerHistory == null
                        ? null
                        : ProviderRequestContextScope.Push(new ProviderRequestContext(
                            providerIdentity,
                            providerHistory,
                            providerHistory as IProviderCompactionBridge,
                            ConversationState: providerState));
                    using var providerHistorySnapshotScope = new ProviderHistorySnapshotScope(
                        thread.Ephemeral ? providerHistory : null,
                        thread.Ephemeral && owner._runtimeRegistry.TryGetRuntime(thread.Id, out var ephemeralRuntime)
                            ? ephemeralRuntime
                            : null);
                    var agentOptions = agent.ChatOptions ?? new ChatOptions();
                    var manualOptions = manualPromptSnapshot is null
                        ? agentOptions
                        : MaintenanceForkRunner.BuildOptions(manualPromptSnapshot);
                    manualOptions.RawRepresentationFactory ??= agentOptions.RawRepresentationFactory;
                    manualOptions.AdditionalProperties ??= agentOptions.AdditionalProperties;
                    if (manualOptions.Tools is not { Count: > 0 } && fallbackTools is { Count: > 0 })
                        manualOptions.Tools = fallbackTools.ToList();
                    var currentConfig = owner._appConfigMonitor?.Current
                        ?? owner.AgentFactory.RuntimeContext.Config;
                    var providerRuntime = owner.AgentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
                        currentConfig,
                        thread.Configuration?.ProviderId,
                        thread.Configuration?.Model);
                    var providerBridge = providerHistory as IProviderCompactionBridge;
                    compactExecution = await coordinator.ExecuteAsync(
                        new CompactionExecutionRequest(
                            CompactionTrigger.Manual,
                            CompactionPhase.Manual,
                            historyForEstimate,
                            threadId,
                            before,
                            thread.LastActiveAt,
                            manualPromptSnapshot,
                            fallbackTools,
                            Options: manualOptions,
                            ProviderBridge: providerBridge),
                        maintenanceCt);
                    status = compactExecution.Status;
                    if (status.Success)
                    {
                        compactionContext = await owner.BuildCompactionContextAsync(
                            thread, manualCoveredTurn!.Id, historyForEstimate,
                            ThreadWorkspaceResolver.Resolve(thread), maintenanceCt);
                        if (compactExecution.Replacement is CompactionReplacement.Neutral neutralReplacement)
                        {
                            pendingNeutralReplacement = RestoreCompactedHistory(neutralReplacement.Messages, compactionContext);
                            status = EstimateRestoredCompaction(status, coordinator, neutralReplacement, pendingNeutralReplacement, manualOptions);
                        }
                        else if (compactExecution.Replacement is CompactionReplacement.ProviderNative nativeReplacement
                                 && providerBridge != null)
                        {
                            await coordinator.InstallProviderNativeAsync(
                                threadId,
                                compactExecution.BackendId,
                                providerBridge,
                                nativeReplacement,
                                maintenanceCt,
                                compactionContext.Items,
                                historyForEstimate.Where(CompactionHistoryPreparation.IsContext).ToArray());
                            await owner.AppendNativeCompactionContextAsync(
                                thread, nativeReplacement.CoveredThroughTurnId!, session, compactionContext, maintenanceCt);
                            owner.InstallResidentModelHistoryReplacement(thread, manualCoveredTurn!.Id, session);
                            installedProviderNative = true;
                            status = EstimateRestoredCompaction(status, coordinator, nativeReplacement, session, manualOptions);
                        }
                        else
                        {
                            throw new InvalidOperationException(
                                $"Compaction backend '{compactExecution.BackendId}' returned no installable replacement.");
                        }
                        owner.InvalidatePromptRequestSnapshot(threadId, "manual_compaction");
                    }
                }
                catch (OperationCanceledException)
                {
                    broker.PublishSystemEvent(
                        "compactCancelled",
                        message: "cancelled",
                        percentLeft: beforeThreshold.PercentLeft,
                        tokenCount: beforeThreshold.Tokens,
                        contextUsage: beforeUsage);
                    return await FinishAsync(new ThreadCompactResult
                    {
                        Outcome = "cancelled",
                        Message = "cancelled",
                        ContextUsage = owner.TryGetContextUsageSnapshot(threadId)
                    });
                }
                catch (Exception ex)
                {
                    owner.Logger?.LogWarning(ex, "Manual compaction failed for thread {ThreadId}", threadId);
                    broker.PublishSystemEvent(
                        "compactFailed",
                        message: ex.Message,
                        percentLeft: beforeThreshold.PercentLeft,
                        tokenCount: beforeThreshold.Tokens,
                        contextUsage: beforeUsage);
                    return await FinishAsync(new ThreadCompactResult
                    {
                        Outcome = "failed",
                        Message = ex.Message,
                        ContextUsage = owner.TryGetContextUsageSnapshot(threadId)
                    });
                }

                switch (status.Outcome)
                {
                    case CompactionOutcome.Micro:
                    case CompactionOutcome.Partial:
                    {
                        tokenTracker.Reset();
                        var coveredTurn = ResolveNewestTerminalTurn(thread);
                        if (!installedProviderNative && pendingNeutralReplacement != null)
                        {
                            if (coveredTurn == null)
                            {
                                throw new InvalidOperationException(
                                    "Cannot commit a neutral compaction replacement without a terminal Turn boundary.");
                            }
                            await TryAppendCompactionCheckpointAsync(
                                threadId,
                                coveredTurn.Id,
                                pendingNeutralReplacement,
                                new PendingCompactionCheckpoint(
                                    "manual",
                                    CompactionOutcomeToWire(status.Outcome),
                                    status.ThresholdBefore.Tokens,
                                    status.ThresholdAfter.Tokens),
                                maintenanceCt);
                            owner.InstallResidentModelHistoryReplacement(thread, coveredTurn.Id, pendingNeutralReplacement);
                            session.Clear();
                            session.AddRange(pendingNeutralReplacement);
                        }

                        await owner.CommitCompactionWorldStateAsync(thread, coveredTurn!.Id, compactionContext!);
                        var contextUsage = await owner.SaveReplacementContextUsageSnapshotAsync(
                            threadId,
                            status.ThresholdAfter.Tokens,
                            source: installedProviderNative
                                ? "provider_compacted_estimate"
                                : "compacted_estimate",
                            ct: maintenanceCt);
                        if (!installedProviderNative)
                        {
                            owner.TryAdvanceResponsesContextWindowAfterReplacement(threadId);
                            await owner.TryReplaceResponsesProviderHistoryAsync(
                                thread,
                                session,
                                "manual_compaction",
                                maintenanceCt);
                        }
                        if (status.Outcome == CompactionOutcome.Partial)
                            owner.TraceCollector?.RecordContextCompaction(threadId);

                        broker.PublishSystemEvent(
                            "compacted",
                            percentLeft: status.ThresholdAfter.PercentLeft,
                            tokenCount: status.ThresholdAfter.Tokens,
                            contextUsage: contextUsage);

                        if (status.Outcome == CompactionOutcome.Partial)
                            await AppendManualCompactionNoticeAsync(thread, status, broker, maintenanceCt);
                        thread.LastActiveAt = DateTimeOffset.UtcNow;
                        await owner.PersistThreadWithMaterializationAsync(thread, maintenanceCt);

                        await owner.RunCompactionHookAsync(
                            HookEvent.PostCompact,
                            thread,
                            coveredTurnId,
                            "manual",
                            status.ThresholdBefore,
                            status.ThresholdAfter,
                            contextUsage,
                            CompactionOutcomeToWire(status.Outcome),
                            maintenanceCt);

                        owner.ThreadRuntimeSignalForBroadcast?.Invoke(
                            threadId,
                            SessionThreadRuntimeSignal.ContextCompacted,
                            null);

                        return await FinishAsync(new ThreadCompactResult
                        {
                            Outcome = CompactionOutcomeToWire(status.Outcome),
                            ContextUsage = contextUsage
                        });
                    }

                    case CompactionOutcome.Skipped:
                        broker.PublishSystemEvent(
                            "compactSkipped",
                            message: status.FailureReason,
                            percentLeft: status.ThresholdAfter.PercentLeft,
                            tokenCount: status.ThresholdAfter.Tokens,
                            contextUsage: beforeUsage);
                        return await FinishAsync(new ThreadCompactResult
                        {
                            Outcome = "skipped",
                            Message = status.FailureReason,
                            ContextUsage = owner.TryGetContextUsageSnapshot(threadId)
                        });

                    case CompactionOutcome.Failed:
                        broker.PublishSystemEvent(
                            "compactFailed",
                            message: status.FailureReason,
                            percentLeft: status.ThresholdAfter.PercentLeft,
                            tokenCount: status.ThresholdAfter.Tokens,
                            contextUsage: beforeUsage);
                        return await FinishAsync(new ThreadCompactResult
                        {
                            Outcome = "failed",
                            Message = status.FailureReason,
                            ContextUsage = owner.TryGetContextUsageSnapshot(threadId)
                        });

                    default:
                        return await FinishAsync(new ThreadCompactResult
                        {
                            Outcome = CompactionOutcomeToWire(status.Outcome),
                            Message = status.FailureReason,
                            ContextUsage = owner.TryGetContextUsageSnapshot(threadId)
                        });
                }
            }
            finally
            {
                await maintenance.CompleteAsync().ConfigureAwait(false);
            }
        }

        public CompactionPipeline GetCompactionPipelineForThread(string threadId)
        {
            owner._runtimeRegistry.TryGetThread(threadId, out var thread);
            return GetCompactionPipelineForThread(threadId, thread);
        }

        public CompactionPipeline GetCompactionPipelineForThread(string threadId, SessionThread? thread) =>
            owner.AgentFactory.GetCompactionPipeline(
                threadId,
                thread?.Configuration?.ProviderId,
                thread?.Configuration?.Model,
                owner._appConfigMonitor?.Current ?? owner.AgentFactory.RuntimeContext.Config,
                thread?.Configuration?.AutoCompactWindow);

        public CompactionCoordinator GetCompactionCoordinatorForThread(string threadId)
        {
            owner._runtimeRegistry.TryGetThread(threadId, out var thread);
            return GetCompactionCoordinatorForThread(threadId, thread);
        }

        public CompactionCoordinator GetCompactionCoordinatorForThread(SessionThread thread) =>
            GetCompactionCoordinatorForThread(thread.Id, thread);

        public CompactionCoordinator GetCompactionCoordinatorForThread(
            string threadId,
            SessionThread? thread,
            EffectiveModelRuntime? modelRuntime = null,
            CompactionPipeline? pipeline = null)
        {
            if (thread is null)
                return new CompactionCoordinator(GetCompactionPipelineForThread(threadId, thread));

            var config = owner._appConfigMonitor?.Current ?? owner.AgentFactory.RuntimeContext.Config;
            var runtime = modelRuntime ?? owner.AgentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
                config,
                thread.Configuration?.ProviderId,
                thread.Configuration?.Model);
            pipeline ??= owner.AgentFactory.GetCompactionPipeline(threadId, config, runtime, thread.Configuration?.AutoCompactWindow);
            if (!runtime.IsOpenAIResponses
                || !runtime.IsChatGptOAuth
                || thread.HistoryMode != HistoryMode.Server
                || thread.ProviderHistorySchemaVersion != ProviderHistorySchema.CurrentSchemaVersion)
                return new CompactionCoordinator(pipeline);

            var factory = owner.AgentFactory.RuntimeContext.ChatClientRegistry
                .GetProviderService<IProviderNativeCompactorFactory>(runtime);
            if (factory == null)
                return new CompactionCoordinator(pipeline);

            return new CompactionCoordinator(
                pipeline,
                _ => new ProviderNativeCompactionBackend(
                    CompactionBackendIds.ChatGptResponsesCompact,
                    factory.CreateCompactor(
                        runtime,
                        owner.AgentFactory.RuntimeContext.ChatClientRegistry.GetChatClient(runtime)),
                    pipeline.EvaluateThreshold,
                    runtime,
                    config,
                    pipeline.EffectiveContextWindow,
                    owner.AgentFactory.ModelRequestEvents),
                pipeline.GetBackendFailureTracker);
        }

        public void CompleteThreadMaintenance(string threadId, ThreadMaintenanceState state)
        {
            try
            {
                if (owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                    && runtime.TryClearMaintenance(state))
                {
                    owner.ThreadRuntimeSignalForBroadcast?.Invoke(threadId, SessionThreadRuntimeSignal.MaintenanceCompleted, null);
                }
            }
            finally
            {
                state.Dispose();
            }
        }

        public void ThrowIfThreadMaintenanceActive(string threadId)
        {
            if (owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                && runtime.Maintenance is { } maintenance)
            {
                throw new InvalidOperationException(
                    $"Thread '{threadId}' has active thread maintenance ({maintenance.Kind}). Wait for it to complete or cancel it first.");
            }
        }

        public async Task TryAppendCompactionCheckpointAsync(
            string threadId,
            string coveredThroughTurnId,
            IReadOnlyList<ChatMessage> replacementHistory,
            PendingCompactionCheckpoint checkpoint,
            CancellationToken ct)
        {
            if (owner.IsPendingPermanentDeletion(threadId))
                return;

            var history = replacementHistory.Select(message => message.Clone()).ToList();

            try
            {
                await owner.Persistence.AppendCompactionCheckpointAsync(
                    threadId,
                    coveredThroughTurnId,
                    history,
                    checkpoint.Trigger,
                    checkpoint.Mode,
                    checkpoint.TokensBefore,
                    checkpoint.TokensAfter,
                    ct);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                owner.Logger?.LogWarning(ex, "Failed to append compaction checkpoint for thread {ThreadId}", threadId);
                throw;
            }
        }

        public static SessionItem CreateCompactionNoticeItem(
            SessionTurn turn,
            int seq,
            string trigger,
            CompactionStatus status,
            string? reason = null)
        {
            var mode = status.Outcome == CompactionOutcome.Micro ? "micro" : "partial";
            return new SessionItem
            {
                Id = SessionIdGenerator.NewItemId(seq),
                TurnId = turn.Id,
                Type = ItemType.SystemNotice,
                Status = ItemStatus.Completed,
                CreatedAt = DateTimeOffset.UtcNow,
                CompletedAt = DateTimeOffset.UtcNow,
                Payload = new SystemNoticePayload
                {
                    Kind = "compacted",
                    Trigger = trigger,
                    Reason = reason,
                    Mode = mode,
                    TokensBefore = status.ThresholdBefore.Tokens,
                    TokensAfter = status.ThresholdAfter.Tokens,
                    PercentLeftAfter = status.ThresholdAfter.PercentLeft,
                    ClearedToolResults = status.ClearedToolResults
                }
            };
        }

        public static string CompactionOutcomeToWire(CompactionOutcome outcome) =>
            outcome switch
            {
                CompactionOutcome.Micro => "micro",
                CompactionOutcome.Partial => "partial",
                CompactionOutcome.Skipped => "skipped",
                CompactionOutcome.Failed => "failed",
                _ => outcome.ToString().ToLowerInvariant()
            };

        private async Task<IReadOnlyList<AITool>> RebuildCurrentThreadToolsForCompactionAsync(
            SessionThread thread,
            CancellationToken ct)
        {
            await owner.EnsurePerThreadAgentIfMissingAsync(thread.Id, thread, ct);
            if (owner._runtimeRegistry.TryGetRuntime(thread.Id, out var runtime)
                && runtime.LatestToolSnapshot is { } snapshot)
            {
                return AgentFactory.ProjectSnapshotTools(snapshot);
            }

            throw new InvalidOperationException(
                $"Thread '{thread.Id}' does not have an effective tool snapshot for compaction.");
        }

        private ThreadMaintenanceRegistration RegisterCompactingMaintenance(string threadId)
        {
            var state = new ThreadMaintenanceState("compacting");
            if (!owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                || !runtime.TrySetMaintenance(state))
            {
                state.Dispose();
                throw new InvalidOperationException(
                    $"Thread '{threadId}' has active thread maintenance. Wait for it to complete or cancel it first.");
            }

            owner.ThreadRuntimeSignalForBroadcast?.Invoke(
                threadId,
                SessionThreadRuntimeSignal.MaintenanceCompactingStarted,
                null);
            return new ThreadMaintenanceRegistration(owner, threadId, state);
        }

        private SessionThread GetLoadedThreadForAdmission(string threadId)
        {
            if (!owner._runtimeRegistry.TryGetThread(threadId, out var thread))
                throw new KeyNotFoundException($"Thread '{threadId}' has no active runtime.");
            return thread;
        }

        private async Task<IReadOnlyList<ChatMessage>> SnapshotSessionHistoryAsync(
            List<ChatMessage> session,
            SessionThread thread,
            CancellationToken ct)
        {
            if (session.Count > 0)
                return session.Select(message => message.Clone()).ToList();

            var fallback = new List<ChatMessage>();
            foreach (var turn in await owner.ReadAllTurnsAsync(thread, ct))
            {
                foreach (var item in turn.Items)
                {
                    if (item.Type == ItemType.UserMessage && item.AsUserMessage is { Text: { } userText } &&
                        !string.IsNullOrWhiteSpace(userText))
                    {
                        fallback.Add(new ChatMessage(ChatRole.User, userText.Trim()));
                    }
                    else if (item.Type == ItemType.AgentMessage &&
                             item.AsAgentMessage is { Text: { } agentText } agentMessage &&
                             !string.Equals(agentMessage.DeliveryMode, "async", StringComparison.Ordinal) &&
                             !string.IsNullOrWhiteSpace(agentText))
                    {
                        fallback.Add(new ChatMessage(ChatRole.Assistant, agentText.Trim()));
                    }
                }
            }

            return fallback;
        }

        private async Task AppendManualCompactionNoticeAsync(
            SessionThread thread,
            CompactionStatus status,
            ThreadEventBroker broker,
            CancellationToken ct)
        {
            var turn = await FindLastCompletedTurnAsync(thread, ct);
            if (turn is null)
                return;

            var noticeItem = CreateCompactionNoticeItem(
                turn,
                turn.Items.Count + 1,
                trigger: "manual",
                status);
            turn.Items.Add(noticeItem);
            if (ThreadWorkingSet.FindResident(thread, turn.Id) is null)
                await owner.Persistence.AppendThreadChangesAsync(
                    thread,
                    [RolloutChangeRecords.ItemAppended(turn.Id, noticeItem)],
                    deleteUnreferencedAttachments: false,
                    ct);
            broker.PublishItemEvent(SessionEventType.ItemStarted, turn.Id, noticeItem);
            broker.PublishItemEvent(SessionEventType.ItemCompleted, turn.Id, noticeItem);
        }

        private async Task<SessionTurn?> FindLastCompletedTurnAsync(SessionThread thread, CancellationToken ct)
        {
            if (thread.Turns.LastOrDefault(static turn => turn.Status == TurnStatus.Completed) is { } resident)
                return resident;
            await foreach (var turn in owner.ReadTurnsAsync(thread, ThreadHistorySortDirection.Descending, includeItems: false, ct))
            {
                if (turn.Status == TurnStatus.Completed)
                    return ThreadWorkingSet.FindResident(thread, turn.Id) ?? await owner.ReadTurnAsync(thread, turn.Id, ct);
            }

            return null;
        }

    }
}
