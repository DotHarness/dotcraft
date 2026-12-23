using System.Security.Cryptography;

namespace DotCraft.Agents;

internal sealed class PreparedImageCache(int maxEntries, long maxBytes)
{
    internal sealed record Entry(string? MediaType, ReadOnlyMemory<byte>? Reencoded, string? Placeholder);

    private readonly Lock _lock = new();
    private readonly Dictionary<string, LinkedListNode<(string Key, Entry Value)>> _entries = [];
    private readonly LinkedList<(string Key, Entry Value)> _recent = [];
    private long _bytes;

    public Entry GetOrAdd(ReadOnlySpan<byte> source, Func<ReadOnlySpan<byte>, Entry> prepare)
    {
        var key = Convert.ToHexString(SHA256.HashData(source));
        lock (_lock)
        {
            if (_entries.TryGetValue(key, out var node))
            {
                _recent.Remove(node);
                _recent.AddFirst(node);
                return node.Value.Value;
            }
        }

        var entry = prepare(source);
        lock (_lock)
        {
            if (_entries.TryGetValue(key, out var existing))
                return existing.Value.Value;
            _entries[key] = _recent.AddFirst((key, entry));
            _bytes += entry.Reencoded?.Length ?? 0;
            while (_entries.Count > maxEntries || _bytes > maxBytes)
            {
                var (evicted, value) = _recent.Last!.Value;
                _recent.RemoveLast();
                _entries.Remove(evicted);
                _bytes -= value.Reencoded?.Length ?? 0;
            }
        }
        return entry;
    }
}
