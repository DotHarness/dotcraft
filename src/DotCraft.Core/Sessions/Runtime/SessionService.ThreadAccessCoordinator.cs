using System.Text.Json;
using DotCraft.Configuration;
using ContextUsageSnapshot = DotCraft.Sessions.Wire.ContextUsageSnapshot;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed partial class ThreadAccessCoordinator(SessionService owner)
    {
        public ContextUsageSnapshot? TryGetContextUsageSnapshot(string threadId, SessionThread? thread = null)
        {
            if (string.IsNullOrWhiteSpace(threadId))
                return null;

            var snapshot = owner.Persistence.LoadContextUsageSnapshot(threadId);
            if (snapshot is null)
                return null;

            try
            {
                var activePipeline = owner._runtimeRegistry.TryGetRuntime(threadId, out var runtime)
                    ? runtime.ActiveCompactionPipeline
                    : null;
                return owner.CreateContextUsageSnapshot(
                    threadId,
                    snapshot.Tokens,
                    snapshot.Source,
                    snapshot.IsEstimate,
                    activePipeline ?? (thread is null ? null : owner.GetCompactionPipelineForThread(threadId, thread)));
            }
            catch (ModelProviderConfigurationException ex) when (ex.ErrorCode == ModelCatalogErrorCode.ProviderNotConfigured)
            {
                return null;
            }
        }

        public ThreadSummaryRuntime GetRuntimeSnapshot(SessionThread thread)
        {
            var snapshot = owner._runtimeRegistry.TryGetRuntime(thread.Id, out var runtime)
                ? runtime.Broker.GetRuntimeSnapshot(thread, runtime.Maintenance?.Kind)
                : ThreadSummaryRuntime.FromThread(thread);
            snapshot.HasBackgroundWork = owner.HasBackgroundWork(thread.Id);
            return snapshot;
        }

        public async IAsyncEnumerable<SessionEvent> Subscribe(
            string threadId,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            if (owner._runtimeRegistry.IsPendingPermanentDeletion(threadId))
                throw new InvalidOperationException($"Thread '{threadId}' is being permanently deleted.");
            if (!owner._runtimeRegistry.TryGetRuntime(threadId, out _) && !owner.Persistence.ThreadExists(threadId))
                throw new ThreadNotFoundException(threadId);
            var broker = owner.GetOrCreateBroker(threadId);
            await foreach (var evt in broker.SubscribeAsync(ct).WithCancellation(ct))
                yield return evt;
        }

        public async Task<SessionThread> GetThreadAsync(string threadId, CancellationToken ct) =>
            await owner.GetOrLoadThreadAsync(threadId, ct);

        public async Task<ThreadHistorySnapshot> ReadThreadSnapshotAsync(string threadId, CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            if (owner._runtimeRegistry.TryGetThread(normalized, out var ephemeral) && ephemeral.Ephemeral)
            {
                var header = JsonSerializer.Deserialize<SessionThread>(
                    JsonSerializer.Serialize(ephemeral, SessionJsonOptions.Default),
                    SessionJsonOptions.Default)!;
                header.Turns = [];
                return new ThreadHistorySnapshot(header, GetRuntimeSnapshot(ephemeral));
            }
            var snapshot = await owner.Persistence.ReadThreadSnapshotAsync(normalized, ct);
            if (!owner._runtimeRegistry.TryGetThread(normalized, out var loaded))
                return snapshot with { PersistedRuntime = snapshot.PersistedRuntime.WithoutExecutionOwner() };
            return snapshot with { PersistedRuntime = GetRuntimeSnapshot(loaded) };
        }

        public Task<ThreadHistoryPage<SessionTurn>> ListThreadTurnsAsync(
            string threadId,
            ThreadHistoryCursor? cursor,
            int limit,
            ThreadHistorySortDirection direction,
            CancellationToken ct) =>
            ListTurnsCoreAsync(NormalizeRequiredThreadId(threadId), cursor, limit, direction, ct);

        public Task<ThreadHistoryPage<ThreadHistoryItem>> ListThreadItemsAsync(
            string threadId,
            string? turnId,
            ThreadHistoryCursor? cursor,
            int limit,
            ThreadHistorySortDirection direction,
            CancellationToken ct) =>
            ListItemsCoreAsync(NormalizeRequiredThreadId(threadId), turnId, cursor, limit, direction, ct);

        public Task<ThreadAttachmentPage> ListThreadAttachmentsAsync(
            string threadId, ThreadAttachmentCursor? cursor, int limit, CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            ThrowIfEphemeral(normalized);
            return owner.Persistence.ListThreadAttachmentsAsync(normalized, cursor, limit, ct);
        }

        public Task<ThreadMessageSearchPage> SearchThreadMessageOccurrencesAsync(
            string threadId,
            string searchTerm,
            ThreadMessageSearchCursor? cursor,
            int limit,
            CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            ThrowIfEphemeral(normalized);
            return owner.Persistence.SearchThreadMessageOccurrencesAsync(normalized, searchTerm, cursor, limit, ct);
        }

        public Task<IReadOnlyList<ThreadHistoryItem>> ReadThreadItemsAsync(
            string threadId,
            string turnId,
            IReadOnlyList<string> itemIds,
            CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            ThrowIfEphemeral(normalized);
            return owner.Persistence.ReadThreadItemsAsync(normalized, turnId, itemIds, ct);
        }

        public Task<IReadOnlyList<ThreadHistoryItem>> ReadThreadCallItemsAsync(
            string threadId, string turnId, IReadOnlyList<string> callIds, CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            ThrowIfEphemeral(normalized);
            return owner.Persistence.ReadThreadCallItemsAsync(normalized, turnId, callIds, ct);
        }

        public async Task<ThreadImageContent?> ReadThreadImageAsync(
            string threadId,
            string turnId,
            string itemId,
            int index,
            CancellationToken ct)
        {
            var normalized = NormalizeRequiredThreadId(threadId);
            if (owner._runtimeRegistry.TryGetRuntime(normalized, out var runtime))
            {
                var liveItem = runtime.Thread.Turns
                    .LastOrDefault(turn => string.Equals(turn.Id, turnId, StringComparison.Ordinal))
                    ?.Items.LastOrDefault(item => string.Equals(item.Id, itemId, StringComparison.Ordinal));
                if (liveItem is not null)
                    return RolloutImageBlobStore.TryExtractImage(owner.Persistence.BlobStore, liveItem, index);
            }

            ThrowIfEphemeral(normalized);
            return await owner.Persistence.ReadThreadImageAsync(normalized, turnId, itemId, index, ct);
        }

        private async Task<ThreadHistoryPage<SessionTurn>> ListTurnsCoreAsync(
            string threadId,
            ThreadHistoryCursor? cursor,
            int limit,
            ThreadHistorySortDirection direction,
            CancellationToken ct)
        {
            ThrowIfEphemeral(threadId);
            var page = await owner.Persistence.ListThreadTurnsAsync(threadId, cursor, limit, direction, ct);
            if (owner._runtimeRegistry.TryGetRuntime(threadId, out _))
                return page;
            foreach (var turn in page.Data)
            {
                if (turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)
                    turn.Status = TurnStatus.Cancelled;
            }
            return page;
        }

        private Task<ThreadHistoryPage<ThreadHistoryItem>> ListItemsCoreAsync(
            string threadId,
            string? turnId,
            ThreadHistoryCursor? cursor,
            int limit,
            ThreadHistorySortDirection direction,
            CancellationToken ct)
        {
            ThrowIfEphemeral(threadId);
            return owner.Persistence.ListThreadItemsAsync(threadId, turnId, cursor, limit, direction, ct);
        }

        private void ThrowIfEphemeral(string threadId)
        {
            if (owner._runtimeRegistry.TryGetThread(threadId, out var thread) && thread.Ephemeral)
                throw new NotSupportedException("Paged history is not supported for ephemeral Threads.");
        }

        public async Task<SessionThread> EnsureThreadLoadedAsync(string threadId, CancellationToken ct)
        {
            var thread = await owner.GetOrLoadThreadAsync(threadId, ct);
            await owner.EnsurePerThreadAgentIfMissingAsync(threadId, thread, ct);
            return thread;
        }
    }
}
