using System.Buffers;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Text;

public sealed class SegmentedBuffer : IBufferWriter<byte>, IDisposable
{
    private sealed class Block : ReadOnlySequenceSegment<byte>
    {
        private readonly byte[] _bytes;

        public Block(int capacity, int index)
        {
            _bytes = ArrayPool<byte>.Shared.Rent(capacity);
            RunningIndex = index;
        }

        public Memory<byte> Available => _bytes.AsMemory(Memory.Length);

        public void Advance(int count) => Memory = _bytes.AsMemory(0, Memory.Length + count);

        public void Link(Block block) => Next = block;

        public Block? Release()
        {
            ArrayPool<byte>.Shared.Return(_bytes);
            return (Block?)Next;
        }
    }

    private Block? _first;
    private Block? _last;

    public int Length { get; private set; }

    public ReadOnlySequence<byte> Written => _first is null ? default
        : new ReadOnlySequence<byte>(_first, 0, _last!, _last!.Memory.Length);

    internal void WriteJson(JsonNode content)
    {
        using var writer = new Utf8JsonWriter(this);
        SegmentedJson.WriteNode(writer, content);
    }

    public void Advance(int count)
    {
        _last!.Advance(count);
        Length += count;
    }

    public Memory<byte> GetMemory(int sizeHint = 0)
    {
        sizeHint = Math.Max(1, sizeHint);
        if (_last is null || _last.Available.Length < sizeHint)
        {
            var block = new Block(Math.Max(_first is null ? 4096 : 32 * 1024, sizeHint), Length);
            _last?.Link(block);
            _first ??= block;
            _last = block;
        }
        return _last.Available;
    }

    public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;

    public void Dispose()
    {
        while (_first is not null)
            _first = _first.Release();
        _last = null;
        Length = 0;
    }
}
