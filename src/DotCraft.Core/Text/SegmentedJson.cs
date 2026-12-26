using System.Buffers;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace DotCraft.Text;

public sealed class SegmentedJson : JsonConverter<JsonNode>
{
    public override JsonNode? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        JsonNode.Parse(ref reader);

    public override void Write(Utf8JsonWriter writer, JsonNode value, JsonSerializerOptions options) =>
        WriteNode(writer, value, options);

    internal static void WriteString(Utf8JsonWriter writer, ReadOnlySpan<char> text)
    {
        const int segmentLength = 2048;
        if (text.Length <= segmentLength)
        {
            writer.WriteStringValue(text);
            return;
        }

        while (text.Length > segmentLength)
        {
            writer.WriteStringValueSegment(text[..segmentLength], isFinalSegment: false);
            text = text[segmentLength..];
        }
        writer.WriteStringValueSegment(text, isFinalSegment: true);
    }

    internal static void WriteNode(Utf8JsonWriter writer, JsonNode? node, JsonSerializerOptions? options = null,
        IReadOnlySet<JsonNode>? omittedStrings = null)
    {
        switch (node)
        {
            case JsonObject obj:
                writer.WriteStartObject();
                foreach (var (key, value) in obj)
                {
                    writer.WritePropertyName(key);
                    WriteNode(writer, value, options, omittedStrings);
                }
                writer.WriteEndObject();
                break;
            case JsonArray array:
                writer.WriteStartArray();
                foreach (var value in array)
                    WriteNode(writer, value, options, omittedStrings);
                writer.WriteEndArray();
                break;
            case JsonValue excluded when omittedStrings?.Contains(excluded) == true:
                writer.WriteStringValue("");
                break;
            case JsonValue scalar when scalar.TryGetValue<string>(out var text):
                WriteString(writer, text);
                break;
            case null:
                writer.WriteNullValue();
                break;
            default:
                node.WriteTo(writer, options);
                break;
        }
    }

    public static long ByteCount(JsonNode? node, IReadOnlySet<JsonNode>? omittedStrings = null)
    {
        using var counter = new Counter();
        using var writer = new Utf8JsonWriter(counter);
        WriteNode(writer, node, omittedStrings: omittedStrings);
        writer.Flush();
        return writer.BytesCommitted;
    }

    private sealed class Counter : IBufferWriter<byte>, IDisposable
    {
        private byte[] _bytes = ArrayPool<byte>.Shared.Rent(4096);

        public void Advance(int count) { }

        public Memory<byte> GetMemory(int sizeHint = 0)
        {
            if (sizeHint > _bytes.Length)
            {
                var previous = _bytes;
                _bytes = ArrayPool<byte>.Shared.Rent(sizeHint);
                ArrayPool<byte>.Shared.Return(previous);
            }
            return _bytes;
        }

        public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;
        public void Dispose() => ArrayPool<byte>.Shared.Return(_bytes);
    }
}
