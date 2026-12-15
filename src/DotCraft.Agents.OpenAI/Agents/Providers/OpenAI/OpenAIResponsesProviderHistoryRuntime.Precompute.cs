using System.Security.Cryptography;
using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed partial class OpenAIResponsesProviderHistoryContext
{
    private sealed record PrecomputeBoundary(
        string ThreadId,
        string GenerationId,
        string ContextWindowId,
        int Count,
        string LastEntryId,
        string Digest);

    public Lazy<ProviderNativeCompactionInput?>? CapturePrecomputeInput()
    {
        if (!_gate.Wait(0))
            return null;
        try
        {
            if (_entries.Count == 0)
                return null;

            var prefix = _entries.ToArray();
            var generation = _generationId;
            var window = _contextWindowId;
            var covered = _coveredSamplingMessageCount;
            var turn = _coveredThroughTurnId;
            var thread = _identity.CurrentThreadId;
            return new Lazy<ProviderNativeCompactionInput?>(() =>
            {
                if (!HasCompleteGroups(prefix.Select(static entry => entry.Entry.Item)))
                    return null;
                var boundary = new PrecomputeBoundary(thread, generation, window,
                    prefix.Length, prefix[^1].Entry.EntryId, PrefixDigest(prefix));
                var items = prefix.Select(static entry =>
                    new ProviderHistoryItem(entry.Entry.EntryId, entry.Entry.Item.Clone())).ToArray();
                return new ProviderNativeCompactionInput(items, covered, turn)
                {
                    Phase = ProviderCompactionPhase.MidTurn,
                    PrecomputeBoundary = JsonSerializer.Serialize(boundary)
                };
            });
        }
        finally
        {
            _gate.Release();
        }
    }

    public async ValueTask<ProviderNativeCompactionReplacement?> TryMergePrecomputedAsync(
        string boundary,
        ProviderNativeCompactionReplacement prepared,
        ProviderCompactionPhase phase,
        IReadOnlyList<ChatMessage> messages,
        ChatOptions? options,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (phase == ProviderCompactionPhase.Manual || string.IsNullOrWhiteSpace(boundary)
            || prepared.Protocol != ModelProviderProtocols.OpenAIResponses
            || prepared.Items.Count == 0 || ReadString(prepared.Items[^1].Payload, "type") != "compaction"
            || prepared.Items.SkipLast(1).Any(item => !ResponsesCompactionHistory.IsRetainedMessage(item.Payload)))
            return null;

        PrecomputeBoundary? cut;
        try
        {
            cut = JsonSerializer.Deserialize<PrecomputeBoundary>(boundary);
        }
        catch (JsonException)
        {
            return null;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (cut is null || cut.ThreadId != _identity.CurrentThreadId
                || cut.GenerationId != _generationId || cut.ContextWindowId != _contextWindowId
                || cut.Count <= 0 || cut.Count > _entries.Count
                || cut.LastEntryId != _entries[cut.Count - 1].Entry.EntryId
                || cut.Digest != PrefixDigest(_entries.Take(cut.Count)))
                return null;

            var projected = _origin is null ? messages : ProviderMessageProjection.Project(messages, _origin);
            var sampling = ModelRequestHistorySanitizer.Sanitize(projected, target: null);
            if (_coveredSamplingMessageCount > sampling.Count)
                return null;

            var items = prepared.Items.ToList();
            foreach (var entry in _entries.Skip(cut.Count))
                items.Add(new ProviderHistoryItem(entry.Entry.EntryId, entry.Entry.Item.Clone()));

            var preTurn = phase == ProviderCompactionPhase.PreTurn;
            if (!preTurn && sampling.Count > _coveredSamplingMessageCount)
            {
                if (!ReferenceEquals(projected, sampling) && !ToolResults(projected).SequenceEqual(ToolResults(sampling)))
                    return null;

                var tail = ResponsesToolSearchMapper.BuildInputItems(
                    sampling.Skip(_coveredSamplingMessageCount), options, BuildCallCorrelationIndex(),
                    itemOrdinalOffset: _entries.Count, useUniqueUserItemIds: _useUniqueUserItemIds,
                    persistItemIds: false);
                items.AddRange(ProjectInputItems(tail.Input));
            }

            var payloads = items.Select(static item => item.Payload).ToArray();
            if (!HasCompleteGroups(payloads))
                return null;

            return prepared with
            {
                Items = items,
                CoveredMessageCount = preTurn ? _coveredSamplingMessageCount : sampling.Count,
                CoveredThroughTurnId = preTurn ? _coveredThroughTurnId : _identity.TurnId ?? _coveredThroughTurnId,
                EstimatedTokensAfter = OpenAIResponsesNativeTokenEstimator.Estimate(payloads, [], options)
            };
        }
        finally
        {
            _gate.Release();
        }
    }

    private static string PrefixDigest(IEnumerable<RuntimeEntry> prefix)
    {
        using var hash = SHA256.Create();
        using var sink = new CryptoStream(Stream.Null, hash, CryptoStreamMode.Write);
        JsonSerializer.Serialize(sink, prefix.Select(static entry => entry.Entry));
        sink.FlushFinalBlock();
        return Convert.ToHexString(hash.Hash!);
    }

    private static IEnumerable<FunctionResultContent> ToolResults(IEnumerable<ChatMessage> messages) =>
        messages.SelectMany(static message => message.Contents).OfType<FunctionResultContent>();

    private static bool HasCompleteGroups(IEnumerable<JsonElement> items)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var calls = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var item in items)
        {
            var type = ReadString(item, "type");
            if (string.IsNullOrWhiteSpace(type) || type == "compaction_trigger"
                || ReadString(item, "id") is { } id && !ids.Add(id))
                return false;
            if (type is "tool_search_call" or "tool_search_output" && ReadString(item, "execution") == "server")
                continue;

            var output = type switch
            {
                "function_call" => "function_call_output",
                "custom_tool_call" => "custom_tool_call_output",
                "tool_search_call" => "tool_search_output",
                _ => null
            };
            if (output is null && type is not ("function_call_output" or "custom_tool_call_output" or "tool_search_output"))
                continue;

            var callId = ReadString(item, "call_id");
            if (string.IsNullOrWhiteSpace(callId))
                return false;
            if (output is not null)
            {
                if (!calls.Add(callId))
                    return false;
                pending.Add(callId, output);
            }
            else if (!pending.Remove(callId, out var expected) || expected != type)
            {
                return false;
            }
        }
        return pending.Count == 0;
    }

    private static string? ReadString(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var property)
        && property.ValueKind == JsonValueKind.String ? property.GetString() : null;
}
