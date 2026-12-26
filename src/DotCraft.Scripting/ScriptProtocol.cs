using System.Buffers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using DotCraft.Text;

namespace DotCraft.Scripting;

public sealed record ScriptProtocolFrame
{
    public int Version { get; init; } = 1;
    public required long Sequence { get; init; }
    public required string Scope { get; init; }
    public required string Type { get; init; }

    [JsonConverter(typeof(SegmentedJson))]
    public JsonNode? Payload { get; init; }
}

public sealed class ScriptProtocolConnection(
    Stream input,
    Stream output,
    int maxFrameBytes) : IAsyncDisposable
{
    private const int BufferSize = 4096;
    private static readonly byte[] LineEnding = Encoding.UTF8.GetBytes(Environment.NewLine);
    private readonly byte[] _readBuffer = new byte[BufferSize];
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private ReadOnlyMemory<byte> _unread;
    private bool _skipLineFeed;
    private bool _disposed;
    private long _outgoingSequence;
    private long _incomingSequence;

    public static JsonSerializerOptions JsonOptions { get; } = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        WriteIndented = false
    };

    public async Task<ScriptProtocolFrame?> ReadAsync(CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        cancellationToken.ThrowIfCancellationRequested();
        using var frame = new FrameBuffer(maxFrameBytes);
        while (true)
        {
            var chunk = _unread;
            _unread = default;
            if (chunk.IsEmpty)
            {
                // Read continuations directly into the frame. At the limit only probe for a terminator.
                var remaining = maxFrameBytes - frame.Length;
                var destination = frame.Length == 0 || remaining == 0 ? _readBuffer.AsMemory() : frame.GetMemory();
                var capacity = Math.Min(destination.Length, BufferSize);
                var request = Math.Min(capacity - 1, remaining) + 1;
                var count = await input.ReadAsync(destination[..request], cancellationToken).ConfigureAwait(false);
                if (count == 0)
                    return frame.Length == 0 ? null : ParseFrame(frame.Written);
                chunk = destination[..count];
            }

            if (_skipLineFeed)
            {
                _skipLineFeed = false;
                if (chunk.Span[0] == '\n')
                    chunk = chunk[1..];
                if (chunk.IsEmpty)
                    continue;
            }

            var end = chunk.Span.IndexOfAny((byte)'\r', (byte)'\n');
            if (end < 0)
            {
                if (frame.Length == 0)
                    frame.Write(chunk.Span);
                else
                    frame.Advance(chunk.Length);
                continue;
            }

            _skipLineFeed = chunk.Span[end] == '\r';
            var tail = chunk[(end + 1)..];
            if (frame.Length == 0)
            {
                _unread = tail;
                return ParseFrame(new ReadOnlySequence<byte>(chunk[..end]));
            }

            tail.CopyTo(_readBuffer);
            _unread = _readBuffer.AsMemory(0, tail.Length);
            frame.Advance(end);
            return ParseFrame(frame.Written);
        }
    }

    private ScriptProtocolFrame ParseFrame(ReadOnlySequence<byte> line)
    {
        ScriptProtocolFrame frame;
        try
        {
            var reader = new Utf8JsonReader(line);
            frame = JsonSerializer.Deserialize<ScriptProtocolFrame>(ref reader, JsonOptions)
                ?? throw new JsonException("Frame was null.");
            if (reader.Read())
                throw new JsonException("Unexpected data after frame.");
        }
        catch (JsonException ex)
        {
            throw new ScriptProtocolException("protocol_invalid_json", ex.Message, ex);
        }
        if (frame.Version != 1)
            throw new ScriptProtocolException("protocol_version_unsupported", $"Unsupported script protocol version {frame.Version}.");
        if (frame.Sequence != ++_incomingSequence)
            throw new ScriptProtocolException("protocol_sequence_invalid", $"Expected sequence {_incomingSequence}, received {frame.Sequence}.");
        return frame;
    }

    public async Task WriteAsync(
        string scope,
        string type,
        JsonNode? payload,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        // Clone before queuing so callers can reuse the payload and custom JsonValue nodes keep their own naming policy.
        payload = payload?.DeepClone();
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            using var buffer = new FrameBuffer(maxFrameBytes);
            using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { MaxDepth = 64 }))
            {
                JsonSerializer.Serialize(writer, new ScriptProtocolFrame
                {
                    Sequence = _outgoingSequence + 1,
                    Scope = scope,
                    Type = type,
                    Payload = payload
                }, JsonOptions);
            }
            cancellationToken.ThrowIfCancellationRequested();
            foreach (var segment in buffer.WithLineEnding())
                await output.WriteAsync(segment, CancellationToken.None).ConfigureAwait(false);
            await output.FlushAsync(CancellationToken.None).ConfigureAwait(false);
            _outgoingSequence++;
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public ValueTask DisposeAsync()
    {
        _disposed = true;
        _writeLock.Dispose();
        return ValueTask.CompletedTask;
    }

    private sealed class FrameBuffer(int limit) : IBufferWriter<byte>, IDisposable
    {
        private readonly SegmentedBuffer _buffer = new();

        public int Length => _buffer.Length;
        public ReadOnlySequence<byte> Written => _buffer.Written;

        public void Advance(int count)
        {
            if (count > limit - Length)
                throw FrameTooLarge();
            _buffer.Advance(count);
        }

        public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;

        public Memory<byte> GetMemory(int sizeHint = 0)
        {
            if (sizeHint > Math.Max(BufferSize, 3L * (limit - Length)))
                throw FrameTooLarge();
            return _buffer.GetMemory(sizeHint);
        }

        public ReadOnlySequence<byte> WithLineEnding()
        {
            _buffer.Write(LineEnding);
            return Written;
        }

        public void Dispose() => _buffer.Dispose();

        private static ScriptProtocolException FrameTooLarge() =>
            new("protocol_frame_too_large", "Script protocol frame exceeds the configured limit.");
    }
}

public sealed class ScriptProtocolException(string code, string message, Exception? inner = null)
    : Exception(message, inner)
{
    public string Code { get; } = code;
}
