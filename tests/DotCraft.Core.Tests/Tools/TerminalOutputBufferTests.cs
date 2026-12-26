using System.Text;
using DotCraft.Tools.BackgroundTerminals;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class TerminalOutputBufferTests
{
    [Fact]
    public void CompleteOutputDoesNotDuplicateOverlappingExcerpts()
    {
        var buffer = new TerminalOutputBuffer();
        buffer.Append("first\n中文😀");
        buffer.Append("\nlast\r\n");

        var result = buffer.Snapshot(100);

        Assert.Equal("first\n中文😀\nlast", result.Output);
        Assert.Equal(result.Output.Length, result.OriginalChars);
        Assert.False(result.Truncated);
    }

    [Fact]
    public void SmallPreviewsAndCursorReadsDoNotCopyTheFullBuffer()
    {
        var buffer = new TerminalOutputBuffer();
        buffer.Append(new string('x', TerminalOutputBuffer.CapacityBytes));
        var from = buffer.Characters;
        buffer.Append("A😀123");
        buffer.Append("😀Z\r");
        buffer.Append("\n");

        var before = GC.GetAllocatedBytesForCurrentThread();
        var snapshot = buffer.Snapshot(4);
        var slice = buffer.Slice(from, 4);
        var tail = buffer.Slice(from, 2, tailOnly: true);
        var raw = buffer.SliceRaw(from);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.InRange(allocated, 0L, 256 * 1024L);
        var newline = Environment.NewLine;
        var total = (int)buffer.Characters - 2;
        Assert.Equal(($"xx{newline}... (truncated, {total - 3} middle chars){newline}Z", total, true), snapshot);
        Assert.Equal($"A{newline}... (truncated, 5 middle chars){newline}😀Z", slice.Text);
        Assert.Equal("Z", tail.Text);
        Assert.StartsWith("A" + newline, buffer.Slice(from, 1).Text);
        Assert.Equal(("A😀123😀Z\r\n", buffer.Characters, false), raw);
    }

    [Fact]
    public void ReadsCrossAnOverlappingHeadAndTailWithoutDuplicatingText()
    {
        var half = TerminalOutputBuffer.CapacityBytes / 2;
        var prefix = new string('x', half - 4);
        var unread = "abcd" + new string('y', half - 3);
        var buffer = new TerminalOutputBuffer();
        buffer.Append(prefix + unread + "\r\n");

        Assert.Equal(prefix + unread, buffer.Snapshot(0).Output);
        Assert.Equal((unread + "\r\n", buffer.Characters, false), buffer.SliceRaw(prefix.Length));
    }

    [Fact]
    public void EvictedMultibyteTextCountsAsLossWithoutForcingPreviewTruncation()
    {
        var half = TerminalOutputBuffer.CapacityBytes / 2;
        var retained = "😀" + new string('\n', half - 4);
        var buffer = new TerminalOutputBuffer();
        buffer.Append(new string('x', half));
        buffer.Append("中" + retained);

        var slice = buffer.Slice(0, 2);

        Assert.Equal("😀", slice.Text);
        Assert.True(slice.Lossy);
        Assert.False(slice.Truncated);
        Assert.Equal((int)buffer.Characters, slice.NewChars);
        Assert.Equal((retained, buffer.Characters, true), buffer.SliceRaw(0));
        Assert.False(buffer.Slice(half + 1, 2).Lossy);
        Assert.Empty(buffer.Slice(buffer.Characters - 1, 2).Text);
    }

    [Theory]
    [InlineData(6)]
    [InlineData(7)]
    public void TruncationKeepsBothEndsWithinBudgetOnCharacterBoundaries(int limit)
    {
        var content = "😀" + string.Concat(Enumerable.Repeat("中😀", 10_000)) + "😀";
        var buffer = new TerminalOutputBuffer();
        buffer.Append(content);

        var result = buffer.Snapshot(limit);

        var parts = result.Output.Split(Environment.NewLine);
        Assert.Equal(3, parts.Length);
        Assert.Equal("😀", parts[0][..2]);
        Assert.EndsWith("😀", parts[2]);
        Assert.InRange(parts[0].Length + parts[2].Length, 1, limit);
        Assert.Equal(content.Length, result.OriginalChars);
        Assert.True(result.Truncated);
        Assert.Equal($"... (truncated, {content.Length - parts[0].Length - parts[2].Length} middle chars)", parts[1]);
        new UTF8Encoding(false, true).GetByteCount(result.Output);
    }

    [Fact]
    public void PrefixRemainsContiguousWhenItsByteBudgetEndsBeforeAMultibyteCharacter()
    {
        var buffer = new TerminalOutputBuffer();
        var head = new string('a', TerminalOutputBuffer.CapacityBytes / 2 - 1);
        buffer.Append(head + "😀");
        buffer.Append(new string('b', TerminalOutputBuffer.CapacityBytes) + "end");

        var result = buffer.Snapshot(0);

        Assert.StartsWith(head + Environment.NewLine, result.Output);
        Assert.EndsWith("end", result.Output);
        Assert.InRange(Encoding.UTF8.GetByteCount(result.Output), 1, TerminalOutputBuffer.CapacityBytes + 100);
        Assert.True(result.Truncated);
    }
}
