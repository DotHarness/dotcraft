using System.Buffers;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Agents;

internal sealed class OpenAIResponsesLiteBodyWriter : IBufferWriter<byte>, IDisposable
{
    private const int BlockSize = 64 * 1024;
    // A single value can otherwise request several times its length in one contiguous span.
    private const int Utf16SegmentSize = 2048;
    private const int Utf8SegmentSize = 8 * 1024;
    private static readonly JsonSerializerOptions Options = ResponsesToolSearchMapper.WireJsonOptions;

    private List<ArraySegment<byte>>? _blocks;
    private byte[] _current = ArrayPool<byte>.Shared.Rent(16 * 1024);
    private byte[]? _decoded;
    private int _offset;
    private int _length;

    internal static BinaryData Encode(JsonObject body)
    {
        using var buffer = new OpenAIResponsesLiteBodyWriter();
        using var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = Options.Encoder });
        buffer.WriteNode(writer, body);
        writer.Flush();
        return buffer.ToBinaryData();
    }

    private void WriteNode(Utf8JsonWriter writer, JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                writer.WriteStartObject();
                for (var i = 0; i < obj.Count; i++)
                {
                    var (key, child) = obj.GetAt(i);
                    writer.WritePropertyName(key);
                    WriteNode(writer, child);
                }
                writer.WriteEndObject();
                break;
            case JsonArray array:
                writer.WriteStartArray();
                for (var i = 0; i < array.Count; i++)
                    WriteNode(writer, array[i]);
                writer.WriteEndArray();
                break;
            case JsonValue scalar when scalar.TryGetValue<JsonElement>(out var element):
                if (element.ValueKind == JsonValueKind.String
                    && JsonMarshal.GetRawUtf8Value(element) is { Length: > Utf8SegmentSize } json)
                    WriteParsedString(writer, json);
                else
                    element.WriteTo(writer);
                break;
            case JsonValue scalar when scalar.TryGetValue<string>(out var value):
                if (value.Length <= Utf16SegmentSize)
                {
                    writer.WriteStringValue(value);
                    break;
                }
                var text = value.AsSpan();
                while (text.Length > Utf16SegmentSize)
                {
                    writer.WriteStringValueSegment(text[..Utf16SegmentSize], isFinalSegment: false);
                    text = text[Utf16SegmentSize..];
                }
                writer.WriteStringValueSegment(text, isFinalSegment: true);
                break;
            case null:
                writer.WriteNullValue();
                break;
            default:
                node.WriteTo(writer, Options);
                break;
        }
    }

    private void WriteParsedString(Utf8JsonWriter writer, ReadOnlySpan<byte> json)
    {
        var reader = new Utf8JsonReader(json);
        reader.Read();
        var text = reader.ValueSpan;
        if (reader.ValueIsEscaped)
        {
            if (_decoded is null || _decoded.Length < text.Length)
            {
                var previous = _decoded;
                _decoded = RentBlock(text.Length);
                Return(previous);
            }
            text = _decoded.AsSpan(0, reader.CopyString(_decoded));
        }
        while (text.Length > Utf8SegmentSize)
        {
            writer.WriteStringValueSegment(text[..Utf8SegmentSize], isFinalSegment: false);
            text = text[Utf8SegmentSize..];
        }
        writer.WriteStringValueSegment(text, isFinalSegment: true);
    }

    private BinaryData ToBinaryData()
    {
        if (_blocks is null)
            return BinaryData.FromBytes(_current.AsSpan(0, _offset).ToArray());

        var bytes = GC.AllocateUninitializedArray<byte>(_length);
        var remaining = bytes.AsSpan();
        foreach (var block in _blocks)
        {
            block.AsSpan().CopyTo(remaining);
            remaining = remaining[block.Count..];
        }
        _current.AsSpan(0, _offset).CopyTo(remaining);
        return BinaryData.FromBytes(bytes);
    }

    public Memory<byte> GetMemory(int sizeHint = 0)
    {
        if (_current.Length - _offset < Math.Max(1, sizeHint))
        {
            (_blocks ??= []).Add(new ArraySegment<byte>(_current, 0, _offset));
            _current = RentBlock(sizeHint);
            _offset = 0;
        }
        return _current.AsMemory(_offset);
    }

    public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;

    public void Advance(int count)
    {
        _offset += count;
        _length += count;
    }

    public void Dispose()
    {
        Return(_current);
        Return(_decoded);
        if (_blocks is null)
            return;
        foreach (var block in _blocks)
            Return(block.Array);
    }

    private static byte[] RentBlock(int length) =>
        length > BlockSize ? GC.AllocateUninitializedArray<byte>(length) : ArrayPool<byte>.Shared.Rent(BlockSize);

    private static void Return(byte[]? block)
    {
        if (block is { Length: <= BlockSize })
            ArrayPool<byte>.Shared.Return(block);
    }
}
