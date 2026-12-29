using System.Text.Json;
using DotCraft.Context.Compaction;
using DotCraft.Context.WorldState;
using Microsoft.Extensions.AI;

namespace DotCraft.Sessions;

internal sealed class RolloutReplayer : IRolloutReplayer
{
    private static readonly JsonSerializerOptions JsonOptions = SessionJsonOptions.Default;

    public Task<ModelHistoryReplayResult> ReplayModelHistoryAsync(
        string rolloutPath,
        IReadOnlyList<SessionTurn> survivingTurns,
        string? excludedTurnId = null,
        CancellationToken ct = default,
        string? expectedThreadId = null)
    {
        ArgumentNullException.ThrowIfNull(survivingTurns);
        return ReplayModelHistoryAsync(
            rolloutPath,
            survivingTurns.Select(static turn => turn.Id).ToList(),
            (ids, _) => Task.FromResult<IReadOnlyList<SessionTurn>>(
                survivingTurns.Where(turn => ids.Contains(turn.Id, StringComparer.Ordinal)).ToList()),
            excludedTurnId,
            ct,
            expectedThreadId);
    }

    public async Task<ModelHistoryReplayResult> ReplayModelHistoryAsync(
        string rolloutPath,
        IReadOnlyList<string> survivingTurnIds,
        Func<IReadOnlyCollection<string>, CancellationToken, Task<IReadOnlyList<SessionTurn>>> readTurns,
        string? excludedTurnId = null,
        CancellationToken ct = default,
        string? expectedThreadId = null,
        Dictionary<string, IReadOnlyList<ChatMessage>>? turnHistories = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(rolloutPath);
        ArgumentNullException.ThrowIfNull(survivingTurnIds);

        if (!File.Exists(rolloutPath))
            return new ModelHistoryReplayResult([], HasModelHistoryRecords: false);

        var orderedTurnIds = survivingTurnIds
            .Where(id => !string.Equals(id, excludedTurnId, StringComparison.Ordinal))
            .ToList();
        var survivingIdSet = orderedTurnIds.ToHashSet(StringComparer.Ordinal);
        var reverseBatches = new List<DecodedModelBatch>();
        var reverseWorldStates = new List<WorldStatePayload>();
        var nativeWorldStateBoundary = false;
        var fallbackTurnIds = new HashSet<string>(StringComparer.Ordinal);
        var warnings = new List<ModelHistoryReplayWarning>();
        var blobStore = RolloutImageBlobStore.FromRolloutPath(rolloutPath);
        var codec = new ModelHistoryCodec(blobStore);
        var hasRecords = false;
        var recordsDecoded = 0;
        var rejectedRecords = 0;
        List<ChatMessage>? replacement = null;
        ContextCompactedPayload? selectedCheckpoint = null;
        var reader = new ReverseJsonlReader(rolloutPath);

        await foreach (var line in reader.ReadLinesAsync(ct))
        {
            if (Utf8JsonlReader.IsWhiteSpace(line.Span))
                continue;

            if (TryPeekRolloutKind(line.Span, out var peekedKind)
                && !IsModelHistoryReplayKind(peekedKind))
            {
                recordsDecoded++;
                continue;
            }

            ThreadRolloutRecord? record;
            try
            {
                record = JsonSerializer.Deserialize<ThreadRolloutRecord>(line.Span, JsonOptions);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
                if (!TryReadEnvelope(line, out var failedKind, out var failedTurnId))
                {
                    Reject("malformed_json", "Skipped a malformed rollout record.", null);
                    continue;
                }

                var checkpointRecord = string.Equals(failedKind, RolloutKinds.ContextCompacted, StringComparison.Ordinal);
                Reject(
                    checkpointRecord ? "invalid_checkpoint" : "malformed_record",
                    checkpointRecord
                        ? "Skipped an unreadable compaction checkpoint."
                        : "Skipped an unreadable rollout record.",
                    failedTurnId,
                    markFallback: RolloutKinds.RebuildsTurnHistory(failedKind));
                continue;
            }

            var kind = record?.Kind;
            var envelopeTurnId = record == null ? null : TryGetEnvelopeTurnId(record, kind);
            if (record == null)
            {
                Reject("empty_record", "Skipped an empty rollout record.", envelopeTurnId);
                continue;
            }

            if (!TryValidateTargetEnvelope(record, kind, out var envelopeError))
            {
                Reject(
                    string.Equals(kind, RolloutKinds.ContextCompacted, StringComparison.Ordinal)
                        ? "invalid_checkpoint"
                        : "malformed_record",
                    envelopeError!,
                    envelopeTurnId,
                    markFallback: RolloutKinds.RebuildsTurnHistory(kind));
                continue;
            }

            recordsDecoded++;
            if (string.Equals(kind, RolloutKinds.ModelHistoryMessagesAppended, StringComparison.Ordinal))
            {
                hasRecords = true;
                var batch = record.ModelHistoryMessagesAppended;
                if (!TryValidateModelBatch(batch, out var batchError))
                {
                    Reject("invalid_model_batch", batchError!, envelopeTurnId);
                    continue;
                }
                var validBatch = batch!;
                if (expectedThreadId != null
                    && !string.Equals(validBatch.ThreadId, expectedThreadId, StringComparison.Ordinal))
                {
                    Reject("cross_thread_record", "Skipped a model-history batch belonging to another thread.", validBatch.TurnId);
                    continue;
                }
                if (!survivingIdSet.Contains(validBatch.TurnId))
                    continue;

                try
                {
                    var decodedMessages = validBatch.Messages
                        .Select(message => codec.Decode(WithTurnId(message, validBatch.TurnId)))
                        .ToList();
                    reverseBatches.Add(new DecodedModelBatch(validBatch.TurnId, decodedMessages));
                }
                catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
                {
                    Reject("invalid_model_batch", "Skipped an undecodable model-history batch.", validBatch.TurnId);
                }
            }
            else if (string.Equals(kind, RolloutKinds.ContextCompacted, StringComparison.Ordinal))
            {
                hasRecords = true;
                var checkpoint = record.ContextCompacted;
                if (!TryValidateCheckpoint(checkpoint, out var checkpointError))
                {
                    Reject(
                        "invalid_checkpoint",
                        checkpointError!,
                        envelopeTurnId,
                        markFallback: false);
                    continue;
                }
                var validCheckpoint = checkpoint!;
                if (expectedThreadId != null
                    && !string.Equals(validCheckpoint.ThreadId, expectedThreadId, StringComparison.Ordinal))
                {
                    Reject(
                        "cross_thread_record",
                        "Skipped a compaction checkpoint belonging to another thread.",
                        validCheckpoint.CoveredThroughTurnId,
                        markFallback: false);
                    continue;
                }
                if (!survivingIdSet.Contains(validCheckpoint.CoveredThroughTurnId)
                    || fallbackTurnIds.Contains(validCheckpoint.CoveredThroughTurnId))
                {
                    continue;
                }

                try
                {
                    replacement = validCheckpoint.ReplacementHistory.Select(codec.Decode).ToList();
                    selectedCheckpoint = validCheckpoint;
                    break;
                }
                catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
                {
                    replacement = null;
                    Reject(
                        "invalid_checkpoint",
                        "Skipped an undecodable compaction checkpoint.",
                        validCheckpoint.CoveredThroughTurnId,
                        markFallback: false);
                }
            }
            else if (string.Equals(kind, RolloutKinds.ProviderHistoryReplaced, StringComparison.Ordinal)
                     && record.ProviderHistoryReplaced is { } providerReplacement
                     && ProviderHistoryReasons.IsNativeCompacted(providerReplacement.Reason)
                     && ProviderHistoryReplayer.IsValidReplacement(
                         providerReplacement, expectedThreadId ?? providerReplacement.ThreadId, survivingIdSet))
            {
                nativeWorldStateBoundary = true;
            }
            else if (string.Equals(kind, RolloutKinds.WorldState, StringComparison.Ordinal)
                     && !nativeWorldStateBoundary)
            {
                hasRecords = true;
                var worldStateRecord = record.WorldState;
                if (!TryValidateWorldState(worldStateRecord, out var worldStateError))
                {
                    // A bad world-state record must not rebuild a turn's history from its projection.
                    Reject("malformed_record", worldStateError!, envelopeTurnId, markFallback: false);
                    continue;
                }
                if (expectedThreadId == null
                    || string.Equals(worldStateRecord!.ThreadId, expectedThreadId, StringComparison.Ordinal))
                {
                    reverseWorldStates.Add(worldStateRecord!);
                }
            }
        }

        reverseBatches.Reverse();
        var messages = replacement ?? [];
        var firstTailTurnIndex = 0;
        if (selectedCheckpoint != null)
        {
            firstTailTurnIndex = orderedTurnIds.FindIndex(id =>
                string.Equals(id, selectedCheckpoint.CoveredThroughTurnId, StringComparison.Ordinal));
        }

        var batchesByTurn = reverseBatches.ToLookup(static batch => batch.TurnId, StringComparer.Ordinal);
        for (var turnIndex = Math.Max(0, firstTailTurnIndex); turnIndex < orderedTurnIds.Count; turnIndex++)
        {
            var turnId = orderedTurnIds[turnIndex];
            if (!batchesByTurn.Contains(turnId) && !(selectedCheckpoint != null && turnIndex == firstTailTurnIndex))
                fallbackTurnIds.Add(turnId);
        }

        var tailFallbackIds = orderedTurnIds
            .Skip(Math.Max(0, firstTailTurnIndex))
            .Where(fallbackTurnIds.Contains)
            .ToList();
        var fallbackTurns = tailFallbackIds.Count == 0
            ? new Dictionary<string, SessionTurn>(StringComparer.Ordinal)
            : (await readTurns(tailFallbackIds, ct)).ToDictionary(static turn => turn.Id, StringComparer.Ordinal);
        for (var turnIndex = Math.Max(0, firstTailTurnIndex); turnIndex < orderedTurnIds.Count; turnIndex++)
        {
            var turnId = orderedTurnIds[turnIndex];
            var start = messages.Count;
            if (fallbackTurns.TryGetValue(turnId, out var turn))
                messages.AddRange(ThreadStore.BuildModelVisibleHistoryFromTurn(turn, blobStore));
            else if (!fallbackTurnIds.Contains(turnId))
            {
                foreach (var batch in batchesByTurn[turnId])
                    messages.AddRange(batch.Messages);
            }
            if (turnHistories != null && messages.Count > start)
                turnHistories[turnId] = messages.GetRange(start, messages.Count - start);
        }

        // Folded last: a turn rebuilt from its projection carries no context items.
        var worldState = FoldWorldState(reverseWorldStates, survivingIdSet, fallbackTurnIds);

        RolloutTelemetry.RecordResume(reader.BytesRead, recordsDecoded, rejectedRecords);
        return new ModelHistoryReplayResult(
            messages,
            hasRecords,
            warnings,
            rejectedRecords,
            fallbackTurnIds,
            reader.BytesRead,
            recordsDecoded,
            worldState,
            selectedCheckpoint);

        void Reject(
            string code,
            string message,
            string? turnId,
            bool markFallback = true)
        {
            rejectedRecords++;
            if (markFallback && !string.IsNullOrWhiteSpace(turnId) && survivingIdSet.Contains(turnId))
                fallbackTurnIds.Add(turnId);
            warnings.Add(new ModelHistoryReplayWarning(code, message, turnId));
        }
    }

    internal static bool TryPeekRolloutKind(ReadOnlySpan<byte> line, out ReadOnlySpan<byte> kind)
    {
        kind = default;
        var end = line.Length - 1;
        while (end >= 0 && line[end] is (byte)' ' or (byte)'\t' or (byte)'\r' or (byte)'\n')
            end--;
        if (end < 1 || line[end] != (byte)'}')
            return false;

        try
        {
            var reader = new Utf8JsonReader(line, isFinalBlock: true, state: default);
            if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
                return false;
            if (!reader.Read() || reader.TokenType != JsonTokenType.PropertyName || !reader.ValueTextEquals("kind"u8))
                return false;
            if (!reader.Read() || reader.TokenType != JsonTokenType.String || reader.ValueIsEscaped)
                return false;

            kind = reader.ValueSpan;
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    public async Task<WorldStateSnapshot?> ReplayWorldStateAsync(
        string rolloutPath,
        IReadOnlyList<string> survivingTurnIds,
        CancellationToken ct = default,
        string? expectedThreadId = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(rolloutPath);
        ArgumentNullException.ThrowIfNull(survivingTurnIds);

        if (!File.Exists(rolloutPath))
            return null;

        var survivingIdSet = survivingTurnIds.ToHashSet(StringComparer.Ordinal);
        var reverseWorldStates = new List<WorldStatePayload>();
        var turnsWithModelHistory = new HashSet<string>(StringComparer.Ordinal);
        var neededModelHistoryTurns = new HashSet<string>(StringComparer.Ordinal);
        var fullWorldStateTurnIds = new HashSet<string>(StringComparer.Ordinal);
        var nativeWorldStateBoundary = false;
        var reader = new ReverseJsonlReader(rolloutPath);

        await foreach (var line in reader.ReadLinesAsync(ct))
        {
            if (Utf8JsonlReader.IsWhiteSpace(line.Span))
                continue;

            var hasPeekedKind = TryPeekRolloutKind(line.Span, out var peekedKind);
            if (hasPeekedKind && !IsModelHistoryReplayKind(peekedKind))
                continue;

            if (hasPeekedKind && peekedKind.SequenceEqual("model_history_messages_appended"u8))
            {
                if (TryPeekModelHistoryTurnId(line.Span, expectedThreadId, out var historyTurnId)
                    && survivingIdSet.Contains(historyTurnId))
                {
                    turnsWithModelHistory.Add(historyTurnId);
                    neededModelHistoryTurns.Remove(historyTurnId);
                    if (neededModelHistoryTurns.Count == 0
                        && (nativeWorldStateBoundary || fullWorldStateTurnIds.Contains(historyTurnId)))
                    {
                        break;
                    }
                }
                continue;
            }

            if (nativeWorldStateBoundary && hasPeekedKind && peekedKind.SequenceEqual("world_state"u8))
                continue;

            ThreadRolloutRecord? record;
            try
            {
                record = JsonSerializer.Deserialize<ThreadRolloutRecord>(line.Span, JsonOptions);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
                continue;
            }

            var kind = record?.Kind;
            if (record == null || string.IsNullOrWhiteSpace(kind))
                continue;

            if (string.Equals(kind, RolloutKinds.ContextCompacted, StringComparison.Ordinal))
            {
                var checkpoint = record.ContextCompacted;
                if (TryValidateCheckpoint(checkpoint, out _)
                    && (expectedThreadId == null || string.Equals(checkpoint!.ThreadId, expectedThreadId, StringComparison.Ordinal))
                    && survivingIdSet.Contains(checkpoint!.CoveredThroughTurnId))
                {
                    turnsWithModelHistory.Add(checkpoint!.CoveredThroughTurnId);
                    break;
                }
            }
            else if (string.Equals(kind, RolloutKinds.ProviderHistoryReplaced, StringComparison.Ordinal)
                     && record.ProviderHistoryReplaced is { } providerReplacement
                     && ProviderHistoryReasons.IsNativeCompacted(providerReplacement.Reason)
                     && ProviderHistoryReplayer.IsValidReplacement(
                         providerReplacement, expectedThreadId ?? providerReplacement.ThreadId, survivingIdSet))
            {
                nativeWorldStateBoundary = true;
                if (neededModelHistoryTurns.Count == 0)
                    break;
            }
            else if (string.Equals(kind, RolloutKinds.WorldState, StringComparison.Ordinal)
                     && !nativeWorldStateBoundary)
            {
                var worldStateRecord = record.WorldState;
                if (!TryValidateWorldState(worldStateRecord, out _))
                    continue;
                if (expectedThreadId == null
                    || string.Equals(worldStateRecord!.ThreadId, expectedThreadId, StringComparison.Ordinal))
                {
                    reverseWorldStates.Add(worldStateRecord!);
                    if (survivingIdSet.Contains(worldStateRecord!.TurnId))
                    {
                        if (!turnsWithModelHistory.Contains(worldStateRecord.TurnId))
                            neededModelHistoryTurns.Add(worldStateRecord.TurnId);
                        if (worldStateRecord.Full)
                        {
                            fullWorldStateTurnIds.Add(worldStateRecord.TurnId);
                            if (neededModelHistoryTurns.Count == 0)
                                break;
                        }
                    }
                }
            }
        }

        if (reverseWorldStates.Count == 0)
            return null;

        var fallbackTurnIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var ws in reverseWorldStates)
        {
            if (!turnsWithModelHistory.Contains(ws.TurnId))
                fallbackTurnIds.Add(ws.TurnId);
        }

        return FoldWorldState(reverseWorldStates, survivingIdSet, fallbackTurnIds);
    }

    public async Task<List<ChatMessage>> ReplayModelHistoryForTurnsAsync(
        string rolloutPath,
        IReadOnlyList<string> targetTurnIds,
        Func<IReadOnlyCollection<string>, CancellationToken, Task<IReadOnlyList<SessionTurn>>> readTurns,
        string? stopAtTurnId = null,
        CancellationToken ct = default,
        string? expectedThreadId = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(rolloutPath);
        ArgumentNullException.ThrowIfNull(targetTurnIds);

        if (targetTurnIds.Count == 0 || !File.Exists(rolloutPath))
            return [];

        var targetSet = targetTurnIds.ToHashSet(StringComparer.Ordinal);
        var boundarySet = string.IsNullOrWhiteSpace(stopAtTurnId)
            ? targetSet
            : new HashSet<string>(targetSet, StringComparer.Ordinal) { stopAtTurnId };
        var reverseBatches = new List<DecodedModelBatch>();
        var blobStore = RolloutImageBlobStore.FromRolloutPath(rolloutPath);
        var codec = new ModelHistoryCodec(blobStore);
        var reader = new ReverseJsonlReader(rolloutPath);

        await foreach (var line in reader.ReadLinesAsync(ct))
        {
            if (Utf8JsonlReader.IsWhiteSpace(line.Span))
                continue;

            var hasPeekedKind = TryPeekRolloutKind(line.Span, out var peekedKind);
            if (hasPeekedKind
                && !peekedKind.SequenceEqual("model_history_messages_appended"u8)
                && !peekedKind.SequenceEqual("context_compacted"u8)
                && !peekedKind.SequenceEqual("provider_history_replaced"u8))
            {
                continue;
            }

            if (hasPeekedKind && peekedKind.SequenceEqual("model_history_messages_appended"u8))
            {
                if (!TryPeekModelHistoryTurnId(line.Span, expectedThreadId, out var historyTurnId)
                    || !targetSet.Contains(historyTurnId))
                {
                    continue;
                }
            }

            ThreadRolloutRecord? record;
            try
            {
                record = JsonSerializer.Deserialize<ThreadRolloutRecord>(line.Span, JsonOptions);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
                continue;
            }

            var kind = record?.Kind;
            if (record == null || string.IsNullOrWhiteSpace(kind))
                continue;

            if (string.Equals(kind, RolloutKinds.ModelHistoryMessagesAppended, StringComparison.Ordinal))
            {
                var batch = record.ModelHistoryMessagesAppended;
                if (!TryValidateModelBatch(batch, out _)
                    || (expectedThreadId != null && !string.Equals(batch!.ThreadId, expectedThreadId, StringComparison.Ordinal))
                    || !targetSet.Contains(batch!.TurnId))
                {
                    continue;
                }

                try
                {
                    var decoded = batch.Messages
                        .Select(message => codec.Decode(WithTurnId(message, batch.TurnId)))
                        .ToList();
                    reverseBatches.Add(new DecodedModelBatch(batch.TurnId, decoded));
                }
                catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
                {
                }
            }
            else if (!string.IsNullOrWhiteSpace(stopAtTurnId)
                     && string.Equals(kind, RolloutKinds.ProviderHistoryReplaced, StringComparison.Ordinal)
                     && record.ProviderHistoryReplaced is { } providerReplacement
                     && ProviderHistoryReasons.IsNativeCompacted(providerReplacement.Reason)
                     && string.Equals(providerReplacement.CoveredThroughTurnId, stopAtTurnId, StringComparison.Ordinal)
                     && ProviderHistoryReplayer.IsValidReplacement(
                         providerReplacement, expectedThreadId ?? providerReplacement.ThreadId, boundarySet))
            {
                break;
            }
            else if (!string.IsNullOrWhiteSpace(stopAtTurnId)
                     && string.Equals(kind, RolloutKinds.ContextCompacted, StringComparison.Ordinal)
                     && record.ContextCompacted is { } checkpoint
                     && TryValidateCheckpoint(checkpoint, out _)
                     && (expectedThreadId == null || string.Equals(checkpoint.ThreadId, expectedThreadId, StringComparison.Ordinal))
                     && string.Equals(checkpoint.CoveredThroughTurnId, stopAtTurnId, StringComparison.Ordinal))
            {
                break;
            }
        }

        reverseBatches.Reverse();
        var batchesByTurn = reverseBatches.ToLookup(static batch => batch.TurnId, StringComparer.Ordinal);
        var missingIds = targetTurnIds.Where(id => !batchesByTurn.Contains(id)).ToList();
        var fallbackTurns = missingIds.Count == 0
            ? new Dictionary<string, SessionTurn>(StringComparer.Ordinal)
            : (await readTurns(missingIds, ct)).ToDictionary(static turn => turn.Id, StringComparer.Ordinal);

        var messages = new List<ChatMessage>();
        foreach (var turnId in targetTurnIds)
        {
            if (fallbackTurns.TryGetValue(turnId, out var turn))
            {
                messages.AddRange(ThreadStore.BuildModelVisibleHistoryFromTurn(turn, blobStore));
                continue;
            }

            foreach (var batch in batchesByTurn[turnId])
                messages.AddRange(batch.Messages);
        }

        return messages;
    }

    public async Task<List<ChatMessage>> ReplayContextSinceLatestNativeCompactionAsync(
        string rolloutPath,
        IReadOnlyList<string> survivingTurnIds,
        CancellationToken ct = default,
        string? expectedThreadId = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(rolloutPath);
        ArgumentNullException.ThrowIfNull(survivingTurnIds);

        if (!File.Exists(rolloutPath))
            return [];

        var survivingIdSet = survivingTurnIds.ToHashSet(StringComparer.Ordinal);
        var reverseBatches = new List<List<ChatMessage>>();
        var blobStore = RolloutImageBlobStore.FromRolloutPath(rolloutPath);
        var codec = new ModelHistoryCodec(blobStore);
        var reader = new ReverseJsonlReader(rolloutPath);

        await foreach (var line in reader.ReadLinesAsync(ct))
        {
            if (Utf8JsonlReader.IsWhiteSpace(line.Span))
                continue;

            var hasPeekedKind = TryPeekRolloutKind(line.Span, out var peekedKind);
            if (hasPeekedKind
                && !peekedKind.SequenceEqual("model_history_messages_appended"u8)
                && !peekedKind.SequenceEqual("context_compacted"u8)
                && !peekedKind.SequenceEqual("provider_history_replaced"u8))
            {
                continue;
            }

            ThreadRolloutRecord? record;
            try
            {
                record = JsonSerializer.Deserialize<ThreadRolloutRecord>(line.Span, JsonOptions);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
                continue;
            }

            var kind = record?.Kind;
            if (record == null || string.IsNullOrWhiteSpace(kind))
                continue;

            if (string.Equals(kind, RolloutKinds.ProviderHistoryReplaced, StringComparison.Ordinal)
                && record.ProviderHistoryReplaced is { } providerReplacement
                && string.Equals(providerReplacement.Reason, ProviderHistoryReasons.RemoteCompaction, StringComparison.Ordinal)
                && ProviderHistoryReplayer.IsValidReplacement(
                    providerReplacement, expectedThreadId ?? providerReplacement.ThreadId, survivingIdSet))
            {
                break;
            }

            if (string.Equals(kind, RolloutKinds.ContextCompacted, StringComparison.Ordinal)
                && record.ContextCompacted is { } checkpoint
                && TryValidateCheckpoint(checkpoint, out _)
                && (expectedThreadId == null || string.Equals(checkpoint.ThreadId, expectedThreadId, StringComparison.Ordinal))
                && survivingIdSet.Contains(checkpoint.CoveredThroughTurnId))
            {
                try
                {
                    var contextMessages = checkpoint.ReplacementHistory
                        .Select(codec.Decode)
                        .Where(CompactionHistoryPreparation.IsContext)
                        .ToList();
                    if (contextMessages.Count > 0)
                        reverseBatches.Add(contextMessages);
                }
                catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
                {
                }
                break;
            }

            if (!string.Equals(kind, RolloutKinds.ModelHistoryMessagesAppended, StringComparison.Ordinal))
                continue;

            var batch = record.ModelHistoryMessagesAppended;
            if (!TryValidateModelBatch(batch, out _)
                || (expectedThreadId != null && !string.Equals(batch!.ThreadId, expectedThreadId, StringComparison.Ordinal))
                || !survivingIdSet.Contains(batch!.TurnId))
            {
                continue;
            }

            try
            {
                var contextMessages = batch.Messages
                    .Select(message => codec.Decode(WithTurnId(message, batch.TurnId)))
                    .Where(CompactionHistoryPreparation.IsContext)
                    .ToList();
                if (contextMessages.Count > 0)
                    reverseBatches.Add(contextMessages);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
            }
        }

        reverseBatches.Reverse();
        return reverseBatches.SelectMany(static messages => messages).ToList();
    }

    private static bool TryPeekModelHistoryTurnId(
        ReadOnlySpan<byte> line,
        string? expectedThreadId,
        out string turnId)
    {
        turnId = string.Empty;
        try
        {
            var reader = new Utf8JsonReader(line, isFinalBlock: true, state: default);
            if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
                return false;

            while (reader.Read() && reader.TokenType != JsonTokenType.EndObject)
            {
                if (reader.TokenType != JsonTokenType.PropertyName)
                    return false;
                var isPayload = reader.ValueTextEquals("modelHistoryMessagesAppended"u8);
                if (!reader.Read())
                    return false;
                if (!isPayload)
                {
                    reader.Skip();
                    continue;
                }
                if (reader.TokenType != JsonTokenType.StartObject)
                    return false;

                string? threadId = null;
                string? parsedTurnId = null;
                var hasMessages = false;
                while (reader.Read() && reader.TokenType != JsonTokenType.EndObject)
                {
                    if (reader.TokenType != JsonTokenType.PropertyName)
                        return false;
                    if (reader.ValueTextEquals("threadId"u8))
                    {
                        if (!reader.Read())
                            return false;
                        threadId = reader.TokenType == JsonTokenType.String ? reader.GetString() : null;
                    }
                    else if (reader.ValueTextEquals("turnId"u8))
                    {
                        if (!reader.Read())
                            return false;
                        parsedTurnId = reader.TokenType == JsonTokenType.String ? reader.GetString() : null;
                    }
                    else if (reader.ValueTextEquals("messages"u8))
                    {
                        if (!reader.Read())
                            return false;
                        hasMessages = reader.TokenType == JsonTokenType.StartArray;
                        reader.Skip();
                    }
                    else
                    {
                        if (!reader.Read())
                            return false;
                        reader.Skip();
                    }
                }

                if (string.IsNullOrWhiteSpace(threadId)
                    || string.IsNullOrWhiteSpace(parsedTurnId)
                    || !hasMessages
                    || (expectedThreadId != null && !string.Equals(threadId, expectedThreadId, StringComparison.Ordinal)))
                {
                    return false;
                }

                turnId = parsedTurnId;
                return true;
            }
            return false;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static bool IsModelHistoryReplayKind(ReadOnlySpan<byte> kind) =>
        kind.SequenceEqual("model_history_messages_appended"u8)
        || kind.SequenceEqual("context_compacted"u8)
        || kind.SequenceEqual("provider_history_replaced"u8)
        || kind.SequenceEqual("world_state"u8);

    private static WorldStateSnapshot? FoldWorldState(
        List<WorldStatePayload> reverseWorldStates,
        IReadOnlySet<string> survivingTurnIds,
        IReadOnlySet<string> fallbackTurnIds)
    {
        reverseWorldStates.Reverse();
        WorldStateSnapshot? baseline = null;
        foreach (var entry in reverseWorldStates)
        {
            if (!survivingTurnIds.Contains(entry.TurnId) || fallbackTurnIds.Contains(entry.TurnId))
                continue;
            if (entry.Full)
                baseline = WorldStateSnapshot.FromJsonObject(entry.State);
            else
                baseline?.ApplyMergePatch(entry.State);
        }

        return baseline;
    }

    private static bool TryValidateTargetEnvelope(
        ThreadRolloutRecord record,
        string? kind,
        out string? error)
    {
        error = null;
        var populatedPayloads = (record.ContextCompacted == null ? 0 : 1)
            + (record.ModelHistoryMessagesAppended == null ? 0 : 1)
            + (record.WorldState == null ? 0 : 1);

        if (kind is not (RolloutKinds.ContextCompacted or RolloutKinds.ModelHistoryMessagesAppended or RolloutKinds.WorldState))
            return true;

        var hasExpectedPayload = kind switch
        {
            RolloutKinds.ContextCompacted => record.ContextCompacted != null,
            RolloutKinds.WorldState => record.WorldState != null,
            _ => record.ModelHistoryMessagesAppended != null
        };
        if (!hasExpectedPayload)
        {
            error = $"Rollout record '{kind}' is missing its object payload.";
            return false;
        }

        if (populatedPayloads != 1)
        {
            error = $"Rollout record '{kind}' contains inconsistent payload fields.";
            return false;
        }

        return true;
    }

    private static bool TryValidateModelBatch(
        ModelHistoryMessagesAppendedPayload? batch,
        out string? error)
    {
        error = null;
        if (batch is null || string.IsNullOrWhiteSpace(batch.ThreadId) || string.IsNullOrWhiteSpace(batch.TurnId))
        {
            error = "Skipped an invalid model-history batch with missing identity fields.";
            return false;
        }
        if (batch.Messages is null)
        {
            error = "Skipped an invalid model-history batch with missing messages.";
            return false;
        }
        if (batch.Messages.Any(static message => message is null))
        {
            error = "Skipped an invalid model-history batch containing a null message.";
            return false;
        }
        return true;
    }

    private static bool TryValidateWorldState(WorldStatePayload? worldState, out string? error)
    {
        error = null;
        if (worldState is null
            || string.IsNullOrWhiteSpace(worldState.ThreadId)
            || string.IsNullOrWhiteSpace(worldState.TurnId))
        {
            error = "Skipped an invalid world-state record with missing identity fields.";
            return false;
        }
        // A persisted null reaches this as a null property, and the fold would dereference it.
        if (worldState.State is null)
        {
            error = "Skipped an invalid world-state record with missing state.";
            return false;
        }
        return true;
    }

    private static bool TryValidateCheckpoint(
        ContextCompactedPayload? checkpoint,
        out string? error)
    {
        error = null;
        if (checkpoint is null
            || string.IsNullOrWhiteSpace(checkpoint.ThreadId)
            || string.IsNullOrWhiteSpace(checkpoint.CoveredThroughTurnId))
        {
            error = "Skipped an invalid compaction checkpoint with missing identity fields.";
            return false;
        }
        if (checkpoint.ReplacementHistory is null)
        {
            error = "Skipped an invalid compaction checkpoint with missing replacement history.";
            return false;
        }
        if (checkpoint.ReplacementHistory.Any(static message => message is null))
        {
            error = "Skipped an invalid compaction checkpoint containing a null message.";
            return false;
        }
        return true;
    }

    private static string? TryGetString(JsonElement value, string propertyName) =>
        value.ValueKind == JsonValueKind.Object
        && value.TryGetProperty(propertyName, out var property)
        && property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;

    private static bool TryReadEnvelope(ReadOnlyMemory<byte> line, out string? kind, out string? turnId)
    {
        try
        {
            using var document = JsonDocument.Parse(line);
            kind = TryGetString(document.RootElement, "kind");
            turnId = TryGetEnvelopeTurnId(document.RootElement, kind);
            return true;
        }
        catch (JsonException)
        {
            kind = null;
            turnId = null;
            return false;
        }
    }

    private static string? TryGetEnvelopeTurnId(ThreadRolloutRecord record, string? kind) =>
        kind switch
        {
            RolloutKinds.ModelHistoryMessagesAppended => record.ModelHistoryMessagesAppended?.TurnId,
            RolloutKinds.ContextCompacted => record.ContextCompacted?.CoveredThroughTurnId,
            RolloutKinds.WorldState => record.WorldState?.TurnId,
            _ => null
        };

    private static string? TryGetEnvelopeTurnId(JsonElement root, string? kind)
    {
        var payloadName = kind is RolloutKinds.ModelHistoryMessagesAppended
            or RolloutKinds.ContextCompacted
            or RolloutKinds.WorldState
            ? RolloutKinds.PayloadProperty(kind)
            : null;
        if (payloadName == null
            || !root.TryGetProperty(payloadName, out var payload)
            || payload.ValueKind != JsonValueKind.Object)
        {
            return null;
        }
        return TryGetString(payload, kind == RolloutKinds.ContextCompacted ? "coveredThroughTurnId" : "turnId");
    }

    private static ModelHistoryMessage WithTurnId(ModelHistoryMessage message, string turnId)
    {
        if (!string.IsNullOrWhiteSpace(message.TurnId))
            return message;

        return new ModelHistoryMessage
        {
            SchemaVersion = message.SchemaVersion,
            TurnId = turnId,
            Role = message.Role,
            MessageId = message.MessageId,
            AuthorName = message.AuthorName,
            CreatedAt = message.CreatedAt,
            AdditionalProperties = message.AdditionalProperties,
            Contents = message.Contents
        };
    }

    private sealed record DecodedModelBatch(string TurnId, IReadOnlyList<ChatMessage> Messages);
}
