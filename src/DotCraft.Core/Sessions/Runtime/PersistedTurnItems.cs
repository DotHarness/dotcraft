using System.Buffers;
using System.Security.Cryptography;
using System.Text.Json;

namespace DotCraft.Sessions;

/// <summary>What a running Turn has persisted of each Item, so later writes append only what changed.</summary>
internal sealed class PersistedTurnItems
{
    private readonly object _lock = new();
    private readonly Dictionary<string, PersistedItem> _persisted = new(StringComparer.Ordinal);
    private bool _known;

    public SemaphoreSlim WriteGate { get; } = new(1, 1);

    public IReadOnlyList<PersistedItem> Capture(SessionTurn turn)
    {
        PersistedItem[] captured;
        var firstPending = -1;
        lock (turn.ItemsLock)
        lock (_lock)
        {
            captured = new PersistedItem[turn.Items.Count];
            for (var i = 0; i < captured.Length; i++)
            {
                var item = turn.Items[i];
                if (_persisted.TryGetValue(item.Id, out var previous) && previous.MatchesCompleted(item))
                {
                    captured[i] = previous;
                    continue;
                }

                if (firstPending < 0)
                    firstPending = i;
                captured[i] = new PersistedItem(item.Snapshot(), []);
            }
        }

        if (firstPending < 0)
            return captured;

        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var sink = new HashingBufferWriter(hash);
        using var writer = new Utf8JsonWriter(sink);
        for (var i = firstPending; i < captured.Length; i++)
        {
            if (captured[i].Digest.Length != 0)
                continue;

            JsonSerializer.Serialize(writer, captured[i].Item, SessionJsonOptions.Default);
            writer.Flush();
            writer.Reset();
            captured[i] = captured[i] with { Digest = hash.GetHashAndReset() };
        }

        return captured;
    }

    /// <summary>Records items as persisted by a write that covered the whole Turn.</summary>
    public void Reset(IReadOnlyList<PersistedItem> items)
    {
        lock (_lock)
        {
            _persisted.Clear();
            foreach (var item in items)
                _persisted[item.Item.Id] = item;
            _known = true;
        }
    }

    /// <summary>Returns the items that differ from what was persisted, or null when nothing is known yet.</summary>
    public IReadOnlyList<PersistedItem>? FindChanged(IReadOnlyList<PersistedItem> items)
    {
        lock (_lock)
        {
            if (!_known)
                return null;
            List<PersistedItem> changed = [];
            foreach (var item in items)
            {
                if (!_persisted.TryGetValue(item.Item.Id, out var previous)
                    || !item.Digest.AsSpan().SequenceEqual(previous.Digest))
                    changed.Add(item);
            }
            return changed;
        }
    }

    public void MarkPersisted(IReadOnlyList<PersistedItem> items)
    {
        lock (_lock)
        {
            foreach (var item in items)
                _persisted[item.Item.Id] = item;
        }
    }

    internal readonly record struct PersistedItem(SessionItem Item, byte[] Digest)
    {
        // Completed payloads are immutable, but the same ID can be republished with a new payload or metadata.
        public bool MatchesCompleted(SessionItem current) =>
            Item.Status == ItemStatus.Completed && current.Status == ItemStatus.Completed
            && ReferenceEquals(Item.Payload, current.Payload)
            && Item.Type == current.Type && Item.TurnId == current.TurnId
            && Item.CreatedAt.EqualsExact(current.CreatedAt)
            && Item.CompletedAt == current.CompletedAt && Item.CompletedAt?.Offset == current.CompletedAt?.Offset
            && Item.InvocationOrigin == current.InvocationOrigin
            && Item.InvocationSourceId == current.InvocationSourceId
            && Item.FreeformCall == current.FreeformCall;
    }

    private sealed class HashingBufferWriter(IncrementalHash hash) : IBufferWriter<byte>, IDisposable
    {
        private byte[] _buffer = ArrayPool<byte>.Shared.Rent(16 * 1024);

        public void Advance(int count) => hash.AppendData(_buffer, 0, count);

        public Memory<byte> GetMemory(int sizeHint = 0) => EnsureCapacity(sizeHint);

        public Span<byte> GetSpan(int sizeHint = 0) => EnsureCapacity(sizeHint);

        public void Dispose() => ArrayPool<byte>.Shared.Return(_buffer);

        private byte[] EnsureCapacity(int sizeHint)
        {
            if (sizeHint > _buffer.Length)
            {
                var previous = _buffer;
                _buffer = ArrayPool<byte>.Shared.Rent(sizeHint);
                ArrayPool<byte>.Shared.Return(previous);
            }

            return _buffer;
        }
    }
}
