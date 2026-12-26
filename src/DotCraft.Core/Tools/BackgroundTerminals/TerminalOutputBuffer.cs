using System.Text;

namespace DotCraft.Tools.BackgroundTerminals;

internal sealed class TerminalOutputBuffer
{
    internal const int CapacityBytes = 1024 * 1024;
    private readonly StringBuilder _head = new();
    private readonly LinkedList<string> _tailChunks = new();
    private readonly object _sync = new();
    private int _headBytes;
    private bool _headComplete;
    private int _tailBytes;
    private long _tailStart;
    private long _characters;
    private long _trailingLineEndings;

    public void Append(string text)
    {
        lock (_sync)
        {
            if (!_headComplete)
            {
                var headCharacters = 0;
                foreach (var rune in text.EnumerateRunes())
                {
                    if (_headBytes + rune.Utf8SequenceLength > CapacityBytes / 2)
                    {
                        _headComplete = true;
                        break;
                    }
                    _headBytes += rune.Utf8SequenceLength;
                    headCharacters += rune.Utf16SequenceLength;
                }
                _head.Append(text.AsSpan(0, headCharacters));
            }
            foreach (var chunk in SplitFrames(text, 8192))
            {
                _tailChunks.AddLast(chunk);
                _tailBytes += Encoding.UTF8.GetByteCount(chunk);
                while (_tailBytes > CapacityBytes / 2)
                {
                    var firstChunk = _tailChunks.First!.Value;
                    _tailChunks.RemoveFirst();
                    var removeChars = 0;
                    foreach (var rune in firstChunk.EnumerateRunes())
                    {
                        _tailBytes -= rune.Utf8SequenceLength;
                        removeChars += rune.Utf16SequenceLength;
                        if (_tailBytes <= CapacityBytes / 2) break;
                    }
                    _tailStart += removeChars;
                    if (removeChars < firstChunk.Length)
                        _tailChunks.AddFirst(firstChunk[removeChars..]);
                }
            }
            _characters += text.Length;
            var tail = text.Length - text.TrimEnd('\r', '\n').Length;
            _trailingLineEndings = tail == text.Length ? _trailingLineEndings + tail : tail;
        }
    }

    public long Characters
    {
        get
        {
            lock (_sync)
                return _characters;
        }
    }

    /// <summary>
    /// Returns output from character offset <paramref name="from"/> to the current end. When the
    /// retained excerpts no longer reach back to that offset, only the retained tail is returned.
    /// </summary>
    public TerminalOutputSlice Slice(long from, int maxCharacters, bool tailOnly = false)
    {
        lock (_sync)
        {
            var end = _characters;
            from = Math.Clamp(from, 0, end);
            var start = SliceStart(from);
            var lossy = start != from;
            var newChars = (int)Math.Min(end - from, int.MaxValue);
            var trimmedEnd = end - _trailingLineEndings;
            var length = (int)Math.Max(0, trimmedEnd - start);
            var limit = maxCharacters > 0 ? Math.Min(maxCharacters, CapacityBytes) : CapacityBytes;
            if (length <= limit)
                return new TerminalOutputSlice(ReadRange(start, length), end, newChars, false, lossy);

            var head = tailOnly ? ReadOnlySpan<char>.Empty : ReadRange(start, (limit + 1) / 2).AsSpan();
            if (!head.IsEmpty && char.IsHighSurrogate(head[^1]))
                head = head[..^1];
            var tailLength = limit - head.Length;
            var tail = ReadRange(trimmedEnd - tailLength, tailLength);
            if (tail.Length != 0 && char.IsLowSurrogate(tail[0]))
                tail = tail[1..];
            if (tailOnly)
                return new TerminalOutputSlice(tail, end, newChars, true, lossy);

            var omitted = length - head.Length - tail.Length;
            return new TerminalOutputSlice(
                $"{head}{Environment.NewLine}... (truncated, {omitted} middle chars){Environment.NewLine}{tail}",
                end,
                newChars,
                true,
                lossy);
        }
    }

    public (string Text, long End, bool Lossy) SliceRaw(long from)
    {
        lock (_sync)
        {
            var end = _characters;
            from = Math.Clamp(from, 0, end);
            var start = SliceStart(from);
            return (ReadRange(start, (int)(end - start)), end, start != from);
        }
    }

    public (string Output, int OriginalChars, bool Truncated) Snapshot(int maxCharacters)
    {
        lock (_sync)
        {
            var total = _characters - _trailingLineEndings;
            var limit = maxCharacters > 0 ? Math.Min(maxCharacters, CapacityBytes) : CapacityBytes;
            var availableHead = (int)Math.Min(_head.Length, total);
            var availableTail = (int)Math.Max(0, total - _tailStart);
            if (total <= limit && availableHead + availableTail >= total)
            {
                var complete = total == 0 ? "(no output)" : ReadRange(0, (int)total);
                return (complete, (int)total, false);
            }

            var headLength = Math.Min(availableHead, (limit + 1) / 2);
            if (headLength > 0 && headLength < availableHead && char.IsHighSurrogate(_head[headLength - 1]))
                headLength--;
            var head = _head.ToString(0, headLength);
            var tailLength = Math.Min(availableTail, limit - headLength);
            var tail = ReadRange(total - tailLength, tailLength).AsSpan();
            if (!tail.IsEmpty && char.IsLowSurrogate(tail[0]))
                tail = tail[1..];
            var omitted = total - head.Length - tail.Length;
            return (
                $"{head}{Environment.NewLine}... (truncated, {omitted} middle chars){Environment.NewLine}{tail}",
                (int)Math.Min(total, int.MaxValue),
                true);
        }
    }

    private long SliceStart(long from) =>
        _head.Length < _tailStart ? Math.Max(from, _tailStart) : from;

    private string ReadRange(long start, int length)
    {
        if (start + length <= _head.Length)
            return _head.ToString((int)start, length);

        return string.Create(length, (Buffer: this, Start: start), static (destination, state) =>
        {
            var (buffer, offset) = state;
            var skip = buffer._characters - offset - destination.Length;
            for (var node = buffer._tailChunks.Last; node != null && !destination.IsEmpty; node = node.Previous)
            {
                var chunk = node.Value.AsSpan();
                if (skip >= chunk.Length)
                {
                    skip -= chunk.Length;
                    continue;
                }

                var end = chunk.Length - (int)skip;
                var count = Math.Min(end, destination.Length);
                chunk.Slice(end - count, count).CopyTo(destination[^count..]);
                destination = destination[..^count];
                skip = 0;
            }
            if (!destination.IsEmpty)
                buffer._head.CopyTo((int)offset, destination, destination.Length);
        });
    }

    public static async Task<TerminalOutputBuffer> ReadAsync(string path, CancellationToken ct)
    {
        var buffer = new TerminalOutputBuffer();
        if (!File.Exists(path))
            return buffer;
        using var reader = new StreamReader(new FileStream(
            path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete,
            4096, FileOptions.Asynchronous | FileOptions.SequentialScan), Encoding.UTF8);
        await foreach (var chunk in ReadChunksAsync(reader, ct))
            buffer.Append(chunk);
        return buffer;
    }

    internal static async IAsyncEnumerable<string> ReadChunksAsync(
        StreamReader reader,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
    {
        var chars = new char[4096];
        var pending = 0;
        while (true)
        {
            var read = await reader.ReadAsync(chars.AsMemory(pending, chars.Length - pending), ct).ConfigureAwait(false);
            if (read == 0)
                break;
            var count = pending + read;
            pending = char.IsHighSurrogate(chars[count - 1]) ? 1 : 0;
            if (count > pending)
                yield return new string(chars, 0, count - pending);
            if (pending != 0)
                chars[0] = chars[count - 1];
        }
        if (pending != 0)
            yield return "\uFFFD";
    }

    internal static IEnumerable<string> SplitFrames(string text, int maxBytes)
    {
        var start = 0;
        var offset = 0;
        var bytes = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            if (bytes + rune.Utf8SequenceLength > maxBytes)
            {
                yield return text[start..offset];
                start = offset;
                bytes = 0;
            }
            offset += rune.Utf16SequenceLength;
            bytes += rune.Utf8SequenceLength;
        }
        if (offset > start)
            yield return text[start..offset];
    }
}

/// <summary>
/// Output read from a terminal cursor. <see cref="End"/> is the cursor after the read, and
/// <see cref="Lossy"/> means earlier unread output is only in the log file.
/// </summary>
internal sealed record TerminalOutputSlice(string Text, long End, int NewChars, bool Truncated, bool Lossy);
