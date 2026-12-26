using System.Buffers;
using System.Security.Cryptography;
using System.Text.Json;

namespace DotCraft.Sessions;

/// <summary>What a running Turn has persisted of each Item, so later writes append only what changed.</summary>
internal sealed class PersistedTurnItems
{
    private readonly List<byte[]> _digests = [];
    private Changes _changes = new();
    private int _removalVersion = -1;

    public SemaphoreSlim WriteGate { get; } = new(1, 1);

    // Live Items reference only the pending positions, not the Turn or its persisted contents.
    internal sealed class Changes
    {
        internal readonly SortedList<int, long> Pending = [];
        private long _revision;

        public void Mark(int position)
        {
            lock (this)
                Pending[position] = ++_revision;
        }

        public void Confirm(int position, long revision)
        {
            if (Pending.TryGetValue(position, out var current) && current == revision)
                Pending.Remove(position);
        }
    }

    internal readonly record struct Candidate(int Position, long Revision, SessionItem Item, byte[] Digest);
    internal readonly record struct Batch(int RemovalVersion, bool Replace, List<Candidate> Items);

    // The caller holds WriteGate through acknowledgement, including saves of the whole Thread.
    public Batch Capture(SessionTurn turn)
    {
        List<Candidate> items = [];
        int removalVersion;
        bool replace;
        lock (turn.ItemsLock)
        {
            removalVersion = turn.RemovalVersion;
            replace = removalVersion != _removalVersion;
            if (replace)
                _changes = new Changes();

            lock (_changes)
            {
                var start = replace ? 0 : _digests.Count;
                var pending = _changes.Pending;
                for (var i = 0; i < pending.Count; i++)
                {
                    var position = pending.GetKeyAtIndex(i);
                    if (position >= start)
                        break;
                    items.Add(new(position, pending.GetValueAtIndex(i), turn.Items[position].Snapshot(), []));
                }

                for (var i = start; i < turn.Items.Count; i++)
                {
                    var item = turn.Items[i];
                    item.Track(_changes, i);
                    items.Add(new(i, _changes.Pending.GetValueOrDefault(i), item.Snapshot(), []));
                }
            }
        }

        if (items.Count == 0)
            return new(removalVersion, replace, items);

        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var sink = new HashingBufferWriter(hash);
        using var writer = new Utf8JsonWriter(sink);
        var written = 0;
        for (var i = 0; i < items.Count; i++)
        {
            var candidate = items[i];
            var item = candidate.Item;
            if (item.AsToolResult?.StructuredValue?.Original is not null)
                item = RolloutPersistencePolicy.CapItemPayloadForPersistence(item);
            JsonSerializer.Serialize(writer, item, SessionJsonOptions.Default);
            writer.Flush();
            writer.Reset();
            var digest = hash.GetHashAndReset();
            if (!replace && candidate.Position < _digests.Count && digest.AsSpan().SequenceEqual(_digests[candidate.Position]))
            {
                if (candidate.Item.Status == ItemStatus.Completed)
                {
                    lock (_changes)
                        _changes.Confirm(candidate.Position, candidate.Revision);
                }
                continue;
            }
            items[written++] = candidate with { Digest = digest };
        }
        items.RemoveRange(written, items.Count - written);
        return new(removalVersion, replace, items);
    }

    public void Acknowledge(Batch batch)
    {
        if (batch.Replace)
            _digests.Clear();
        _removalVersion = batch.RemovalVersion;
        lock (_changes)
        {
            foreach (var (position, revision, item, digest) in batch.Items)
            {
                if (position == _digests.Count)
                    _digests.Add(digest);
                else
                    _digests[position] = digest;

                // In-progress payloads may change in place without a property assignment.
                if (item.Status != ItemStatus.Completed)
                    _changes.Pending.TryAdd(position, revision);
                else
                    _changes.Confirm(position, revision);
            }
        }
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
