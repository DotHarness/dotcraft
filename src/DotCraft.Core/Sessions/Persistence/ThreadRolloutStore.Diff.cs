using System.Buffers;
using System.Text.Json;
using DotCraft.Text;
using DotCraft.Tools;

namespace DotCraft.Sessions;

internal sealed partial class ThreadRolloutStore
{
    private List<ThreadRolloutRecord> BuildRecords(SessionThread? previous, SessionThread current)
    {
        var records = new List<ThreadRolloutRecord>();

        if (previous == null || ThreadBaselineChanged(previous, current))
            records.Add(CreateThreadOpenedRecord(current));

        var previousTurns = previous?.Turns.ToDictionary(t => t.Id, StringComparer.Ordinal) ?? [];
        foreach (var liveTurn in current.Turns)
        {
            var turn = liveTurn.Snapshot();
            if (!previousTurns.TryGetValue(turn.Id, out var previousTurn))
            {
                records.Add(CreateTurnStartedRecord(turn));
                foreach (var item in turn.Items)
                    records.Add(RolloutChangeRecords.ItemAppended(turn.Id, item));

                if (turn.Status != TurnStatus.Running)
                    records.Add(CreateTurnCompletedRecord(turn));
                continue;
            }

            if (TurnsEquivalent(previousTurn, turn))
                continue;

            if (TryBuildIncrementalTurnRecords(previousTurn, turn, records))
                continue;

            records.Add(CreateTurnStartedRecord(turn));
            foreach (var item in turn.Items)
                records.Add(RolloutChangeRecords.ItemAppended(turn.Id, item));

            if (turn.Status != TurnStatus.Running)
                records.Add(CreateTurnCompletedRecord(turn));
        }

        if (!string.Equals(previous?.DisplayName, current.DisplayName, StringComparison.Ordinal))
        {
            records.Add(new ThreadRolloutRecord
            {
                Kind = RolloutKinds.ThreadNameUpdated,
                Timestamp = current.LastActiveAt,
                ThreadNameUpdated = new ThreadNameUpdatedPayload
                {
                    ThreadId = current.Id,
                    DisplayName = current.DisplayName
                }
            });
        }

        var previousQueue = previous?.QueuedInputs ?? [];
        var currentQueue = current.QueuedInputs;
        foreach (var queued in currentQueue.Where(q => previousQueue.All(p => !string.Equals(p.Id, q.Id, StringComparison.Ordinal))))
            records.Add(RolloutChangeRecords.QueuedInputAdded(current.Id, queued));

        foreach (var removed in previousQueue.Where(p => currentQueue.All(q => !string.Equals(q.Id, p.Id, StringComparison.Ordinal))))
            records.Add(RolloutChangeRecords.QueuedInputRemoved(current.Id, removed.Id, current.LastActiveAt));

        foreach (var currentQueued in currentQueue)
        {
            var previousQueued = previousQueue.FirstOrDefault(q => string.Equals(q.Id, currentQueued.Id, StringComparison.Ordinal));
            if (previousQueued != null && !string.Equals(previousQueued.Status, currentQueued.Status, StringComparison.Ordinal))
                records.Add(RolloutChangeRecords.QueuedInputUpdated(current.Id, currentQueued, current.LastActiveAt));
        }

        var previousQueueIds = previousQueue.Select(q => q.Id).ToList();
        var currentQueueIds = currentQueue.Select(q => q.Id).ToList();
        if (previousQueueIds.Count == currentQueueIds.Count
            && !previousQueueIds.SequenceEqual(currentQueueIds, StringComparer.Ordinal)
            && previousQueueIds.ToHashSet(StringComparer.Ordinal).SetEquals(currentQueueIds))
        {
            records.Add(RolloutChangeRecords.QueuedInputReordered(current.Id, currentQueueIds, current.LastActiveAt));
        }

        if (previous == null || previous.Status != current.Status || previous.LastActiveAt != current.LastActiveAt)
        {
            records.Add(new ThreadRolloutRecord
            {
                Kind = RolloutKinds.ThreadStatusChanged,
                Timestamp = current.LastActiveAt,
                ThreadStatusChanged = new RolloutThreadStatusChangedPayload
                {
                    ThreadId = current.Id,
                    Status = current.Status,
                    LastActiveAt = current.LastActiveAt
                }
            });
        }

        return records;
    }

    private static bool ThreadBaselineChanged(SessionThread previous, SessionThread current)
    {
        if (!string.Equals(previous.UserId, current.UserId, StringComparison.Ordinal))
            return true;
        if (!string.Equals(previous.OriginChannel, current.OriginChannel, StringComparison.Ordinal))
            return true;
        if (!string.Equals(previous.ChannelContext, current.ChannelContext, StringComparison.Ordinal))
            return true;
        if (previous.CreatedAt != current.CreatedAt)
            return true;
        if (previous.HistoryMode != current.HistoryMode)
            return true;
        if (!string.Equals(previous.ForkedFromId, current.ForkedFromId, StringComparison.Ordinal))
            return true;
        if (previous.Ephemeral != current.Ephemeral)
            return true;
        if (!JsonEquals(previous.Worktree, current.Worktree))
            return true;
        if (!JsonEquals(previous.GitInfo, current.GitInfo))
            return true;
        if (!JsonEquals(previous.Source, current.Source))
            return true;
        if (!JsonEquals(previous.Configuration, current.Configuration))
            return true;
        if (!ThreadDynamicToolDeclaration.Match(previous.DynamicToolDeclarations, current.DynamicToolDeclarations))
            return true;
        if (previous.ProviderHistorySchemaVersion != current.ProviderHistorySchemaVersion)
            return true;
        return !JsonEquals(previous.Metadata, current.Metadata);
    }

    private bool TryBuildIncrementalTurnRecords(
        SessionTurn previousTurn,
        SessionTurn currentTurn,
        List<ThreadRolloutRecord> records)
    {
        var statusChanged = previousTurn.Status != currentTurn.Status;
        if (statusChanged && IsTerminal(previousTurn.Status))
            return false;
        if (currentTurn.Items.Count < previousTurn.Items.Count)
            return false;
        if (!TurnIdentityEquivalent(previousTurn, currentTurn, statusChanged))
            return false;

        for (var i = 0; i < previousTurn.Items.Count; i++)
        {
            if (!string.Equals(
                    previousTurn.Items[i].Id,
                    currentTurn.Items[i].Id,
                    StringComparison.Ordinal))
                return false;
        }

        if (!statusChanged
            && IsTerminal(currentTurn.Status)
            && !TurnCompletionMetadataEquivalent(previousTurn, currentTurn))
            return false;

        for (var i = 0; i < currentTurn.Items.Count; i++)
        {
            var capped = RolloutPersistencePolicy.CapItemPayloadForPersistence(currentTurn.Items[i], BlobStore);
            if (i >= previousTurn.Items.Count
                || !JsonEquals(previousTurn.Items[i], capped))
            {
                records.Add(RolloutChangeRecords.ItemAppended(currentTurn.Id, capped));
            }
        }

        if (statusChanged)
            records.Add(CreateTurnCompletedRecord(currentTurn));

        return true;
    }

    private static bool TurnIdentityEquivalent(
        SessionTurn previousTurn,
        SessionTurn currentTurn,
        bool statusChanged)
    {
        var sampledModelMatches = previousTurn.SampledModel == currentTurn.SampledModel
            || (statusChanged
                && IsTerminal(currentTurn.Status)
                && (currentTurn.SampledModel != null || previousTurn.SampledModel == null));
        var inputMatches = JsonEquals(
                previousTurn.Input,
                currentTurn.Input == null ? null : RolloutPersistencePolicy.CapItemPayloadForPersistence(currentTurn.Input))
            || (previousTurn.Input == null
                && currentTurn.Input != null
                && currentTurn.Items.Skip(previousTurn.Items.Count).Any(item => item.Type == ItemType.UserMessage));

        return string.Equals(previousTurn.Id, currentTurn.Id, StringComparison.Ordinal)
            && string.Equals(previousTurn.ThreadId, currentTurn.ThreadId, StringComparison.Ordinal)
            && previousTurn.StartedAt == currentTurn.StartedAt
            && string.Equals(previousTurn.OriginChannel, currentTurn.OriginChannel, StringComparison.Ordinal)
            && JsonEquals(previousTurn.Initiator, currentTurn.Initiator)
            && previousTurn.Origin == currentTurn.Origin
            && sampledModelMatches
            && inputMatches;
    }

    private static bool IsTerminal(TurnStatus status) =>
        status is TurnStatus.Completed or TurnStatus.Failed or TurnStatus.Cancelled;

    private static bool TurnCompletionMetadataEquivalent(SessionTurn previousTurn, SessionTurn currentTurn) =>
        previousTurn.Status == currentTurn.Status
        && previousTurn.CompletedAt == currentTurn.CompletedAt
        && JsonEquals(previousTurn.TokenUsage, currentTurn.TokenUsage)
        && JsonEquals(previousTurn.Error, currentTurn.Error)
        && string.Equals(previousTurn.ProviderError, currentTurn.ProviderError, StringComparison.Ordinal)
        && previousTurn.HttpStatus == currentTurn.HttpStatus
        && previousTurn.SampledModel == currentTurn.SampledModel;

    private bool TurnsEquivalent(SessionTurn previous, SessionTurn current)
    {
        var capped = RolloutPersistencePolicy.CapTurnItemsForPersistence(current.Snapshot(), BlobStore);
        using var baseline = new SegmentedBuffer();
        WriteTurn(baseline, previous);
        using var comparison = new ComparingBufferWriter(baseline.Written);
        WriteTurn(comparison, capped);
        return comparison.Matches;
    }

    private static void WriteTurn(IBufferWriter<byte> output, SessionTurn turn)
    {
        using var writer = new Utf8JsonWriter(output);
        JsonSerializer.Serialize(writer, turn, JsonOptions);
    }

    private sealed class ComparingBufferWriter(ReadOnlySequence<byte> remaining) : IBufferWriter<byte>, IDisposable
    {
        private byte[] _buffer = ArrayPool<byte>.Shared.Rent(32 * 1024);
        private bool _mismatch;

        public bool Matches => !_mismatch && remaining.IsEmpty;

        public void Advance(int count)
        {
            if (_mismatch)
                return;

            var reader = new SequenceReader<byte>(remaining);
            if (reader.IsNext(_buffer.AsSpan(0, count), advancePast: true))
                remaining = remaining.Slice(reader.Position);
            else
                _mismatch = true;
        }

        public Memory<byte> GetMemory(int sizeHint = 0)
        {
            if (sizeHint > _buffer.Length)
            {
                var previous = _buffer;
                _buffer = ArrayPool<byte>.Shared.Rent(sizeHint);
                ArrayPool<byte>.Shared.Return(previous);
            }

            return _buffer;
        }

        public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;

        public void Dispose() => ArrayPool<byte>.Shared.Return(_buffer);
    }

    private static bool JsonEquals<T>(T? left, T? right)
    {
        return JsonSerializer.Serialize(left, JsonOptions) == JsonSerializer.Serialize(right, JsonOptions);
    }

    private static ThreadRolloutRecord CreateThreadOpenedRecord(SessionThread thread)
    {
        return new ThreadRolloutRecord
        {
            Kind = RolloutKinds.ThreadOpened,
            Timestamp = thread.LastActiveAt,
            ThreadOpened = new ThreadOpenedPayload
            {
                ThreadId = thread.Id,
                UserId = thread.UserId,
                OriginChannel = thread.OriginChannel,
                ChannelContext = thread.ChannelContext,
                Source = PersistedThreadSourceCodec.Encode(thread.Source),
                ForkedFromId = thread.ForkedFromId,
                Ephemeral = thread.Ephemeral,
                Worktree = thread.Worktree,
                GitInfo = thread.GitInfo,
                CreatedAt = thread.CreatedAt,
                LastActiveAt = thread.LastActiveAt,
                Metadata = new Dictionary<string, string>(thread.Metadata),
                HistoryMode = thread.HistoryMode,
                Configuration = thread.Configuration,
                Composition = thread.Composition,
                DynamicToolDeclarations = thread.DynamicToolDeclarations,
                ProviderHistorySchemaVersion = thread.ProviderHistorySchemaVersion,
                TurnSequenceHighWatermark = thread.TurnSequenceHighWatermark
            }
        };
    }

    private static ThreadRolloutRecord CreateTurnStartedRecord(SessionTurn turn)
    {
        return new ThreadRolloutRecord
        {
            Kind = RolloutKinds.TurnStarted,
            Timestamp = turn.StartedAt,
            TurnStarted = new TurnStartedPayload
            {
                Turn = new SessionTurn
                {
                    Id = turn.Id,
                    ThreadId = turn.ThreadId,
                    Status = turn.Status == TurnStatus.Completed || turn.Status == TurnStatus.Failed || turn.Status == TurnStatus.Cancelled
                        ? TurnStatus.Running
                        : turn.Status,
                    StartedAt = turn.StartedAt,
                    CompletedAt = null,
                    TokenUsage = null,
                    Error = null,
                    OriginChannel = turn.OriginChannel,
                    Initiator = turn.Initiator,
                    Origin = turn.Origin,
                    SampledModel = turn.SampledModel,
                    Items = []
                }
            }
        };
    }

    private static ThreadRolloutRecord CreateTurnCompletedRecord(SessionTurn turn)
    {
        return new ThreadRolloutRecord
        {
            Kind = RolloutKinds.TurnCompleted,
            Timestamp = turn.CompletedAt ?? turn.StartedAt,
            TurnCompleted = new TurnCompletedPayload
            {
                TurnId = turn.Id,
                Status = turn.Status,
                CompletedAt = turn.CompletedAt,
                TokenUsage = turn.TokenUsage,
                Error = turn.Error,
                ProviderError = turn.ProviderError,
                HttpStatus = turn.HttpStatus,
                OriginChannel = turn.OriginChannel,
                Initiator = turn.Initiator,
                SampledModel = turn.SampledModel
            }
        };
    }
}
