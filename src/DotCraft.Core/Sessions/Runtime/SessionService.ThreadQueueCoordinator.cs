using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using DotCraft.Sessions.Wire;
using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed class ThreadQueueCoordinator(SessionService owner)
    {
        public async Task<QueuedTurnInput> EnqueueAsync(
            string threadId,
            IList<AIContent> content,
            SenderContext? sender,
            CancellationToken ct,
            SessionInputSnapshot? inputSnapshot)
        {
            if (content.Count == 0 && inputSnapshot?.MaterializedInputParts is not { Count: > 0 })
                throw new InvalidOperationException("Queued input must not be empty.");

            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (thread.Status != ThreadStatus.Active)
                throw new InvalidOperationException($"Thread '{threadId}' is not Active (current status: {thread.Status}). Cannot enqueue input.");

            var activeTurnId = thread.Turns
                .LastOrDefault(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                ?.Id;

            var nativeParts = inputSnapshot?.NativeInputParts?.ToList()
                ?? content.Select(c => c.ToWireInputPart()).ToList();
            var materializedParts = inputSnapshot?.MaterializedInputParts?.ToList()
                ?? nativeParts;
            var displayText = inputSnapshot?.DisplayText
                ?? SessionWireMapper.BuildDisplayText(nativeParts);
            var triggerInfo = TurnTriggerScope.Current;

            var queued = new QueuedTurnInput
            {
                Id = SessionIdGenerator.NewQueuedInputId(),
                ThreadId = threadId,
                ClientUserMessageId = inputSnapshot?.ClientUserMessageId,
                NativeInputParts = nativeParts,
                MaterializedInputParts = materializedParts,
                DisplayText = displayText,
                Sender = sender,
                Status = "queued",
                CreatedAt = DateTimeOffset.UtcNow,
                ReadyAfterTurnId = activeTurnId,
                TriggerKind = triggerInfo?.Kind,
                TriggerLabel = triggerInfo?.Label,
                TriggerRefId = triggerInfo?.RefId,
                TriggerStatus = triggerInfo?.Status,
                SentAsGoal = inputSnapshot?.SentAsGoal,
                Origin = inputSnapshot?.Origin
            };

            IReadOnlyList<QueuedTurnInput> queueSnapshot;
            using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
            {
                if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                    thread = cachedThread;

                queued = queued with
                {
                    ReadyAfterTurnId = thread.Turns
                        .LastOrDefault(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                        ?.Id
                };

                var queue = thread.QueuedInputs.ToList();
                queue.Add(queued);
                thread.QueuedInputs = queue;
                await owner.PersistThreadChangesAsync(thread, [RolloutChangeRecords.QueuedInputAdded(threadId, queued)], ct);
                queueSnapshot = queue.ToList();
            }

            owner.PublishQueueUpdated(thread.Id, queueSnapshot);
            return queued;
        }

        public async Task<string> SteerAsync(
            string threadId,
            string expectedTurnId,
            IList<AIContent> content,
            SenderContext? sender,
            CancellationToken ct,
            SessionInputSnapshot? inputSnapshot)
        {
            if (string.IsNullOrWhiteSpace(expectedTurnId))
                throw new InvalidOperationException("expectedTurnId must not be empty.");
            if (content.Count == 0 && inputSnapshot?.MaterializedInputParts is not { Count: > 0 })
                throw new InvalidOperationException("Steer input must not be empty.");

            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (ToolPlanningThreadClassifier.Classify(thread) is ToolPlanningThreadKind.Internal)
                throw new InvalidOperationException($"Thread '{threadId}' is internal and cannot be steered.");
            if (thread.Source.SubAgent is not null)
                throw new InvalidOperationException($"Thread '{threadId}' is a SubAgent child and cannot be steered directly.");

            var nativeParts = inputSnapshot?.NativeInputParts?.ToList()
                ?? content.Select(static value => value.ToWireInputPart()).ToList();
            var materializedParts = inputSnapshot?.MaterializedInputParts?.ToList() ?? nativeParts;
            var displayText = inputSnapshot?.DisplayText ?? SessionWireMapper.BuildDisplayText(nativeParts);
            var triggerInfo = TurnTriggerScope.Current;
            IReadOnlyList<QueuedTurnInput> queueSnapshot;
            string activeTurnId;

            using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
            {
                if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                    thread = cachedThread;

                if (thread.Status != ThreadStatus.Active)
                    throw new InvalidOperationException($"Thread '{threadId}' is not Active (current status: {thread.Status}). Cannot steer input.");
                if (owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime) && runtime.Maintenance != null)
                    throw new InvalidOperationException($"Thread '{threadId}' is running maintenance and cannot be steered.");

                var activeTurn = thread.Turns.LastOrDefault(turn =>
                    turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                    ?? throw new InvalidOperationException($"Thread '{threadId}' has no active turn to steer.");
                if (!string.Equals(activeTurn.Id, expectedTurnId, StringComparison.Ordinal))
                    throw new InvalidOperationException(
                        $"Expected active turn id '{expectedTurnId}' but found '{activeTurn.Id}'.");

                activeTurnId = activeTurn.Id;
                var queue = thread.QueuedInputs.ToList();
                var steered = new QueuedTurnInput
                {
                    Id = SessionIdGenerator.NewQueuedInputId(),
                    ThreadId = threadId,
                    ClientUserMessageId = inputSnapshot?.ClientUserMessageId,
                    NativeInputParts = nativeParts,
                    MaterializedInputParts = materializedParts,
                    DisplayText = displayText,
                    Sender = sender,
                    Status = "guidancePending",
                    CreatedAt = DateTimeOffset.UtcNow,
                    ReadyAfterTurnId = activeTurn.Id,
                    TriggerKind = triggerInfo?.Kind,
                    TriggerLabel = triggerInfo?.Label,
                    TriggerRefId = triggerInfo?.RefId,
                    TriggerStatus = triggerInfo?.Status,
                    SentAsGoal = inputSnapshot?.SentAsGoal
                };
                queue.Add(steered);
                thread.QueuedInputs = queue;
                await owner.PersistThreadChangesAsync(thread, [RolloutChangeRecords.QueuedInputAdded(threadId, steered)], ct);
                queueSnapshot = queue.ToList();
            }

            owner.PublishQueueUpdated(thread.Id, queueSnapshot);
            owner.SignalForegroundHandOver(activeTurnId);
            owner._subAgentCommunicationRuntime.PublishSteer(thread.Id, AgentPath.Root);
            return activeTurnId;
        }

        public async Task<IReadOnlyList<QueuedTurnInput>> RemoveAsync(
            string threadId,
            string queuedInputId,
            CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            IReadOnlyList<QueuedTurnInput> queueSnapshot;
            using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
            {
                if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                    thread = cachedThread;

                var queue = thread.QueuedInputs.ToList();
                var removed = queue.RemoveAll(q => string.Equals(q.Id, queuedInputId, StringComparison.Ordinal));
                if (removed == 0)
                    throw new KeyNotFoundException($"Queued input '{queuedInputId}' not found.");

                thread.QueuedInputs = queue;
                thread.LastActiveAt = DateTimeOffset.UtcNow;
                await owner.PersistThreadChangesAsync(
                    thread,
                    [RolloutChangeRecords.QueuedInputRemoved(threadId, queuedInputId, thread.LastActiveAt)],
                    ct,
                    deleteUnreferencedAttachments: false);
                queueSnapshot = queue.ToList();
            }

            owner.PublishQueueUpdated(thread.Id, queueSnapshot);
            return queueSnapshot;
        }

        public async Task<IReadOnlyList<QueuedTurnInput>> ReorderAsync(
            string threadId,
            IReadOnlyList<string> orderedQueuedInputIds,
            CancellationToken ct)
        {
            ArgumentNullException.ThrowIfNull(orderedQueuedInputIds);

            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            IReadOnlyList<QueuedTurnInput> queueSnapshot;
            var changed = false;
            using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
            {
                if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                    thread = cachedThread;

                var queue = thread.QueuedInputs.ToList();
                var reordered = BuildReorderedQueuedInputs(queue, orderedQueuedInputIds);
                changed = !queue.Select(q => q.Id).SequenceEqual(reordered.Select(q => q.Id), StringComparer.Ordinal);
                if (changed)
                {
                    thread.QueuedInputs = reordered;
                    thread.LastActiveAt = DateTimeOffset.UtcNow;
                    await owner.PersistThreadChangesAsync(
                        thread,
                        [RolloutChangeRecords.QueuedInputReordered(threadId, reordered.Select(static q => q.Id).ToList(), thread.LastActiveAt)],
                        ct);
                }

                queueSnapshot = thread.QueuedInputs.ToList();
            }

            if (changed)
                owner.PublishQueueUpdated(thread.Id, queueSnapshot);
            return queueSnapshot;
        }

        public async Task<IReadOnlyList<QueuedTurnInput>> UpdateAsync(
            string threadId,
            string queuedInputId,
            string expectedTurnId,
            string status,
            CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(expectedTurnId))
                throw new InvalidOperationException("expectedTurnId must not be empty.");
            if (string.IsNullOrWhiteSpace(queuedInputId))
                throw new InvalidOperationException("queuedInputId must not be empty.");
            if (!string.Equals(status, "queued", StringComparison.Ordinal)
                && !string.Equals(status, "guidancePending", StringComparison.Ordinal))
            {
                throw new InvalidOperationException("status must be 'queued' or 'guidancePending'.");
            }

            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            IReadOnlyList<QueuedTurnInput> queueSnapshot;
            var changed = false;
            var handsOverForeground = false;
            using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
            {
                if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                    thread = cachedThread;

                var queue = thread.QueuedInputs.ToList();
                var queueIndex = queue.FindIndex(q => string.Equals(q.Id, queuedInputId, StringComparison.Ordinal));
                if (queueIndex < 0)
                    throw new KeyNotFoundException($"Queued input '{queuedInputId}' not found.");

                var queued = queue[queueIndex];
                if (string.Equals(queued.Status, status, StringComparison.Ordinal))
                {
                    if (string.Equals(status, "guidancePending", StringComparison.Ordinal)
                        && !string.Equals(queued.ReadyAfterTurnId, expectedTurnId, StringComparison.Ordinal))
                    {
                        throw new InvalidOperationException($"Queued input '{queuedInputId}' is pending guidance for a different turn.");
                    }
                    queueSnapshot = queue;
                }
                else if (string.Equals(status, "guidancePending", StringComparison.Ordinal))
                {
                    if (!string.Equals(queued.Status, "queued", StringComparison.Ordinal))
                        throw new InvalidOperationException($"Queued input '{queuedInputId}' cannot transition from '{queued.Status}' to guidancePending.");
                    if (thread.Status != ThreadStatus.Active)
                        throw new InvalidOperationException($"Thread '{threadId}' is not Active (current status: {thread.Status}). Cannot promote queued guidance.");
                    var turn = thread.Turns.LastOrDefault(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                        ?? throw new InvalidOperationException($"Thread '{threadId}' has no active turn to guide.");
                    if (!string.Equals(turn.Id, expectedTurnId, StringComparison.Ordinal))
                        throw new InvalidOperationException($"Expected active turn id '{expectedTurnId}' but found '{turn.Id}'.");

                    queue[queueIndex] = queued with { Status = "guidancePending", ReadyAfterTurnId = turn.Id };
                    thread.QueuedInputs = queue;
                    thread.LastActiveAt = DateTimeOffset.UtcNow;
                    await owner.PersistThreadChangesAsync(
                        thread,
                        [RolloutChangeRecords.QueuedInputUpdated(threadId, queue[queueIndex], thread.LastActiveAt)],
                        ct);
                    queueSnapshot = queue.ToList();
                    changed = true;
                    handsOverForeground = !string.Equals(
                        queued.TriggerKind,
                        SubAgentSessionControl.SubAgentFollowupTriggerKind,
                        StringComparison.Ordinal);
                }
                else
                {
                    if (!string.Equals(queued.Status, "guidancePending", StringComparison.Ordinal))
                        throw new InvalidOperationException($"Queued input '{queuedInputId}' cannot transition from '{queued.Status}' to queued.");
                    if (!string.Equals(queued.ReadyAfterTurnId, expectedTurnId, StringComparison.Ordinal))
                        throw new InvalidOperationException($"Queued input '{queuedInputId}' is not pending guidance for turn '{expectedTurnId}'.");

                    queue[queueIndex] = queued with { Status = "queued" };
                    thread.QueuedInputs = queue;
                    thread.LastActiveAt = DateTimeOffset.UtcNow;
                    await owner.PersistThreadChangesAsync(
                        thread,
                        [RolloutChangeRecords.QueuedInputUpdated(threadId, queue[queueIndex], thread.LastActiveAt)],
                        ct);
                    queueSnapshot = queue.ToList();
                    changed = true;
                }
            }

            if (changed)
            {
                owner.PublishQueueUpdated(thread.Id, queueSnapshot);
                if (string.Equals(status, "guidancePending", StringComparison.Ordinal))
                {
                    if (handsOverForeground)
                        owner.SignalForegroundHandOver(expectedTurnId);
                    var rootThreadId = string.IsNullOrWhiteSpace(thread.Source.SubAgent?.RootThreadId)
                        ? thread.Id
                        : thread.Source.SubAgent.RootThreadId;
                    var targetAgentPath = string.IsNullOrWhiteSpace(thread.Source.SubAgent?.AgentPath)
                        ? AgentPath.Root
                        : thread.Source.SubAgent.AgentPath;
                    owner._subAgentCommunicationRuntime.PublishSteer(rootThreadId, targetAgentPath);
                }
            }
            return queueSnapshot;
        }

        public Task TryStartNextAsync(string threadId, CancellationToken ct, bool propagateFailure = false) =>
            StartAsync(threadId, queuedInputId: null, explicitStart: false, observe: null, ct, propagateFailure);

        /// <summary>Starts a chosen or the first queued input on an idle thread, even while the queue is paused.</summary>
        public async Task<string> StartQueuedAsync(
            string threadId,
            string? queuedInputId,
            Func<IAsyncEnumerable<SessionEvent>, IAsyncEnumerable<SessionEvent>>? observe,
            CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            if (thread.Status != ThreadStatus.Active)
                throw new InvalidOperationException($"Thread '{threadId}' is not Active (current status: {thread.Status}). Cannot start queued input.");
            if (thread.Turns.Any(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                || (owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime) && runtime.Maintenance != null))
            {
                throw new InvalidOperationException($"Thread '{threadId}' already has a running Turn.");
            }
            if (queuedInputId is not null
                && thread.QueuedInputs.All(q => !string.Equals(q.Id, queuedInputId, StringComparison.Ordinal)))
            {
                throw new KeyNotFoundException($"Queued input '{queuedInputId}' not found.");
            }

            return await StartAsync(threadId, queuedInputId, explicitStart: true, observe, ct)
                ?? throw new InvalidOperationException($"Thread '{threadId}' has no queued input to start.");
        }

        private async Task<string?> StartAsync(
            string threadId,
            string? queuedInputId,
            bool explicitStart,
            Func<IAsyncEnumerable<SessionEvent>, IAsyncEnumerable<SessionEvent>>? observe,
            CancellationToken ct,
            bool propagateFailure = false)
        {
            QueuedTurnInput? queued = null;
            SessionThread? thread = null;
            try
            {
                thread = await owner.GetOrLoadThreadAsync(threadId, ct);
                owner.EnsureThreadCompositionAvailable(thread);
                IReadOnlyList<QueuedTurnInput> queueSnapshot;
                using (await owner.AcquireThreadQueueLockAsync(threadId, ct))
                {
                    if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                        thread = cachedThread;

                    var queue = thread.QueuedInputs.ToList();
                    var notificationsMayWake = explicitStart || owner.MayWakeForTaskNotifications();
                    var queueIndex = queuedInputId is not null
                        ? queue.FindIndex(q => string.Equals(q.Id, queuedInputId, StringComparison.Ordinal))
                        : queue.FindIndex(q => string.Equals(q.Status, "queued", StringComparison.Ordinal)
                            && (explicitStart || q.Wake != false)
                            && (notificationsMayWake || !IsTaskNotification(q)));
                    if (queueIndex < 0)
                        return null;

                    var maintenanceKind = owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                        ? runtime.Maintenance?.Kind
                        : null;
                    var state = ThreadSummaryRuntime.FromThread(thread, maintenanceKind);
                    if (state.Busy || (!explicitStart && (state.QueuePaused || state.WaitingOnPlanConfirmation)))
                        return null;

                    queued = queue[queueIndex];
                    queue.RemoveAt(queueIndex);
                    thread.QueuedInputs = queue;
                    thread.LastActiveAt = DateTimeOffset.UtcNow;
                    await owner.PersistThreadChangesAsync(
                        thread,
                        [RolloutChangeRecords.QueuedInputRemoved(threadId, queued.Id, thread.LastActiveAt)],
                        ct,
                        deleteUnreferencedAttachments: false);
                    queueSnapshot = queue.ToList();
                }

                owner.PublishQueueUpdated(thread.Id, queueSnapshot);

                var content = await ResolveInputPartsAsync(queued.MaterializedInputParts.ToList(), ct);
                if (content.Count == 0)
                    return null;

                using var triggerScope = CreateQueuedInputTriggerScope(queued);
                if (!owner._runtimeRegistry.TryGetRuntime(threadId, out var activeRuntime))
                    throw new InvalidOperationException($"Thread '{threadId}' has no active runtime.");
                var eventChannel = await owner.StartTurnAsync(
                    activeRuntime,
                    content,
                    queued.Sender,
                    messages: null,
                    new SessionInputSnapshot
                    {
                        ClientUserMessageId = queued.ClientUserMessageId,
                        NativeInputParts = queued.NativeInputParts,
                        MaterializedInputParts = queued.MaterializedInputParts,
                        DisplayText = queued.DisplayText,
                        DeliveryMode = "queued",
                        QueuedInputId = queued.Id,
                        SentAsGoal = queued.SentAsGoal,
                        Origin = queued.Origin
                    },
                    ct);
                var events = eventChannel.ReadAllAsync(ct);
                if (observe != null)
                    events = observe(events);
                if (!SubAgentSessionControl.TryObserveQueuedChildTurn(owner, thread, events))
                {
                    _ = Task.Run(async () =>
                    {
                        await foreach (var _ in events.WithCancellation(CancellationToken.None)) { }
                    }, CancellationToken.None);
                }
                return eventChannel.TurnId;
            }
            catch (Exception ex)
            {
                owner.Logger?.LogError(ex, "Failed to start queued input {QueuedInputId} for thread {ThreadId}", queued?.Id, threadId);
                if (thread != null && queued != null)
                {
                    IReadOnlyList<QueuedTurnInput>? queueSnapshot = null;
                    using (await owner.AcquireThreadQueueLockAsync(threadId, CancellationToken.None))
                    {
                        if (owner._runtimeRegistry.TryGetThread(threadId, out var cachedThread))
                            thread = cachedThread;

                        var queue = thread.QueuedInputs.ToList();
                        if (queue.All(q => !string.Equals(q.Id, queued.Id, StringComparison.Ordinal)))
                        {
                            queue.Insert(0, queued);
                            thread.QueuedInputs = queue;
                            var records = new List<ThreadRolloutRecord> { RolloutChangeRecords.QueuedInputAdded(threadId, queued) };
                            if (queue.Count > 1)
                                records.Add(RolloutChangeRecords.QueuedInputReordered(threadId, queue.Select(static q => q.Id).ToList(), thread.LastActiveAt));
                            await owner.PersistThreadChangesAsync(thread, records, CancellationToken.None);
                            queueSnapshot = queue.ToList();
                        }
                    }

                    if (queueSnapshot != null)
                        owner.PublishQueueUpdated(thread.Id, queueSnapshot);
                }
                if (explicitStart || propagateFailure)
                    throw;
                return null;
            }
        }

        public Task<List<AIContent>> ResolveInputPartsAsync(
            List<SessionInputPart> parts,
            CancellationToken ct) =>
            SessionInputPartResolver.ResolvePersistedAsync(parts, ct);

        private static List<QueuedTurnInput> BuildReorderedQueuedInputs(
            IReadOnlyList<QueuedTurnInput> queue,
            IReadOnlyList<string> orderedQueuedInputIds)
        {
            if (orderedQueuedInputIds.Count != queue.Count)
                throw new ArgumentException("orderedQueuedInputIds must contain every current queued input ID exactly once.", nameof(orderedQueuedInputIds));

            var byId = queue.ToDictionary(q => q.Id, StringComparer.Ordinal);
            var seen = new HashSet<string>(StringComparer.Ordinal);
            var reordered = new List<QueuedTurnInput>(queue.Count);
            foreach (var queuedInputId in orderedQueuedInputIds)
            {
                if (string.IsNullOrWhiteSpace(queuedInputId))
                    throw new ArgumentException("orderedQueuedInputIds must not contain empty IDs.", nameof(orderedQueuedInputIds));
                if (!seen.Add(queuedInputId))
                    throw new ArgumentException("orderedQueuedInputIds must not contain duplicate IDs.", nameof(orderedQueuedInputIds));
                if (!byId.TryGetValue(queuedInputId, out var queuedInput))
                    throw new ArgumentException($"Queued input '{queuedInputId}' is not in the current queue.", nameof(orderedQueuedInputIds));
                reordered.Add(queuedInput);
            }

            return reordered;
        }

        private static IDisposable CreateQueuedInputTriggerScope(QueuedTurnInput queued) =>
            TurnTriggerScope.Set(string.IsNullOrWhiteSpace(queued.TriggerKind)
                ? null
                : new TurnTriggerInfo
                {
                    Kind = queued.TriggerKind,
                    Label = queued.TriggerLabel,
                    RefId = queued.TriggerRefId,
                    Status = queued.TriggerStatus
                });

    }
}
