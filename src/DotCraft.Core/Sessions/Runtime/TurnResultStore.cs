using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using DotCraft.Text;

namespace DotCraft.Sessions;

[JsonConverter(typeof(ToolResultContent.Converter))]
internal sealed record ToolResultContent(JsonNode Inline, TurnResultStore.Entry? Original = null)
{
    public JsonNode Read() => Original?.Read() ?? Inline;

    public ToolResultContent Snapshot() => Original is null ? new(Inline.DeepClone()) : this;

    internal sealed class Converter : JsonConverter<ToolResultContent>
    {
        public override ToolResultContent Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
            new(JsonNode.Parse(ref reader)!);

        public override void Write(Utf8JsonWriter writer, ToolResultContent value, JsonSerializerOptions options)
        {
            if (value.Original is { } entry)
            {
                using var bytes = new SegmentedBuffer();
                entry.ReadInto(bytes);
                writer.WriteRawValue(bytes.Written, skipInputValidation: true);
            }
            else
            {
                SegmentedJson.WriteNode(writer, value.Inline, options);
            }
        }
    }
}

internal sealed class TurnResultStore
{
    private readonly Lock _writeLock = new();
    private FileStream? _file;
    private long _length;

    // Outstanding events keep the file handle alive after Turn execution ends.
    internal sealed class Entry(FileStream file, long offset, int length)
    {
        public JsonNode Read()
        {
            using var bytes = new SegmentedBuffer();
            ReadInto(bytes);
            var reader = new Utf8JsonReader(bytes.Written);
            return JsonNode.Parse(ref reader)!;
        }

        public void ReadInto(SegmentedBuffer bytes)
        {
            while (bytes.Length < length)
            {
                var destination = bytes.GetSpan(32 * 1024);
                var count = RandomAccess.Read(file.SafeFileHandle,
                    destination[..Math.Min(destination.Length, length - bytes.Length)], offset + bytes.Length);
                if (count == 0)
                    throw new EndOfStreamException();
                bytes.Advance(count);
            }
        }
    }

    public ToolResultContent Store(JsonNode content, bool ephemeral)
    {
        if (ephemeral || ThreadSummaryProjection.IsFileChange(content))
            return new(content);

        using var buffer = new SegmentedBuffer();
        buffer.WriteJson(content);
        if (buffer.Length <= RolloutPersistencePolicy.ToolResultMaxBytes)
            return new(content);

        var preview = RolloutPersistencePolicy.StructuredPreview(buffer.Written);
        try
        {
            lock (_writeLock)
            {
                _file ??= OpenTemporaryFile();
                var offset = _length;
                foreach (var part in buffer.Written)
                {
                    RandomAccess.Write(_file.SafeFileHandle, part.Span, offset);
                    offset += part.Length;
                }
                var entry = new Entry(_file, _length, buffer.Length);
                _length = offset;
                return new(preview, entry);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            System.Diagnostics.Trace.TraceWarning("Could not offload tool result: {0}", ex.Message);
            return new(content);
        }
    }

    internal static FileStream OpenTemporaryFile()
    {
        var options = new FileStreamOptions
        {
            Mode = FileMode.CreateNew,
            Access = FileAccess.ReadWrite,
            Share = FileShare.None,
            Options = FileOptions.RandomAccess,
            BufferSize = 1
        };
        var path = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
        if (OperatingSystem.IsWindows())
        {
            options.Options |= FileOptions.DeleteOnClose;
            return new FileStream(path, options);
        }

        options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        var file = new FileStream(path, options);
        try
        {
            File.Delete(path);
            return file;
        }
        catch
        {
            file.Dispose();
            throw;
        }
    }
}
