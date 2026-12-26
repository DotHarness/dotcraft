using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Scripting;

namespace DotCraft.CodeMode.Tests;

public sealed class ScriptProtocolTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(32)]
    [InlineData(4096)]
    public async Task ReadAsync_HandlesSplitUtf8AndAdjacentFramesThroughEof(int chunkSize)
    {
        const string first = """{"version":1,"sequence":1,"scope":"cell","type":"data","payload":{"Key":"café","key":"€"}}""";
        const string second = """{"sequence":2,"scope":"cell","type":"next"}""";
        const string last = """{"sequence":3,"scope":"cell","type":"done"}""";
        using var input = new ChunkedStream(Encoding.UTF8.GetBytes($"{first}\r\n{second}\n{last}"), chunkSize);
        await using var connection = new ScriptProtocolConnection(input, Stream.Null, Encoding.UTF8.GetByteCount(first));

        var frame = await connection.ReadAsync(default);
        Assert.Equal("next", (await connection.ReadAsync(default))!.Type);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => connection.ReadAsync(new CancellationToken(true)));
        Assert.Equal("done", (await connection.ReadAsync(default))!.Type);
        Assert.Null(await connection.ReadAsync(default));
        Assert.Equal("café", frame!.Payload!["Key"]!.GetValue<string>());
        Assert.Equal("€", frame.Payload["key"]!.GetValue<string>());
    }

    [Fact]
    public async Task ReadAsync_RejectsUnterminatedInputAtTheFirstExcessByte()
    {
        const int limit = 5000;
        var json = $$"""{"sequence":1,"scope":"cell","type":"data","payload":"{{new string('é', 4000)}}"}""";
        using var input = new MemoryStream(Encoding.UTF8.GetBytes(json));
        await using var connection = new ScriptProtocolConnection(input, Stream.Null, limit);

        var error = await Assert.ThrowsAsync<ScriptProtocolException>(() => connection.ReadAsync(default));

        Assert.Equal("protocol_frame_too_large", error.Code);
        Assert.Equal(limit + 1, input.Position);
    }

    [Theory]
    [InlineData("\n", "protocol_invalid_json")]
    [InlineData("""{"Sequence":1,"scope":"cell","type":"data"}""", "protocol_invalid_json")]
    [InlineData("""{"sequence":1,"scope":"cell","type":"data"}{}""", "protocol_invalid_json")]
    [InlineData("""{"version":2,"sequence":1,"scope":"cell","type":"data"}""", "protocol_version_unsupported")]
    [InlineData("""{"sequence":2,"scope":"cell","type":"data"}""", "protocol_sequence_invalid")]
    public async Task ReadAsync_PreservesProtocolErrors(string json, string code)
    {
        using var input = new MemoryStream(Encoding.UTF8.GetBytes(json));
        await using var connection = new ScriptProtocolConnection(input, Stream.Null, 256);

        var error = await Assert.ThrowsAsync<ScriptProtocolException>(() => connection.ReadAsync(default));

        Assert.Equal(code, error.Code);
    }

    [Fact]
    public async Task WriteAsync_ChecksExactWireBytesBeforeSendingAnyPartOfTheFrame()
    {
        var payload = new JsonObject
        {
            ["Data"] = new string('x', 2047) + "😀\r\n<&>" + new string('界', 48_000),
            ["data"] = JsonValue.Create(new { MixedCase = "café\n<&>" })
        };
        var frame = new { Version = 1, Sequence = 1, Scope = "cell", Type = "data", Payload = payload.DeepClone() };
        var json = JsonSerializer.SerializeToUtf8Bytes(frame, ScriptProtocolConnection.JsonOptions);
        using var stream = new MemoryStream();
        foreach (var limit in new[] { 128, json.Length - 1 })
        {
            using var rejected = new MemoryStream();
            await using var limited = new ScriptProtocolConnection(rejected, rejected, limit);
            var error = await Assert.ThrowsAsync<ScriptProtocolException>(() => limited.WriteAsync("cell", "data", payload, default));
            Assert.Equal("protocol_frame_too_large", error.Code);
            Assert.Equal(0, rejected.Length);
            await limited.WriteAsync("cell", "data", null, default);
            rejected.Position = 0;
            Assert.Equal(1, (await limited.ReadAsync(default))!.Sequence);
        }

        using var output = new BufferedStream(stream, 16 * 1024);
        await using var connection = new ScriptProtocolConnection(stream, output, json.Length);
        await connection.WriteAsync("cell", "data", payload, default);
        byte[] expected = [.. json, .. Encoding.UTF8.GetBytes(Environment.NewLine)];
        Assert.Equal(expected, stream.ToArray());

        stream.Position = 0;
        var received = await connection.ReadAsync(default);
        Assert.Equal(payload["Data"]!.GetValue<string>(), received!.Payload!["Data"]!.GetValue<string>());
        Assert.Equal("café\n<&>", received.Payload["data"]!["MixedCase"]!.GetValue<string>());
        Assert.Null(await connection.ReadAsync(default));
    }

    [Fact]
    public async Task ExactBlockAtEof_KeepsTheLastFrameWithoutANewline()
    {
        const int frameSize = 36 * 1024;
        static string Frame(string text) => $$"""{"sequence":1,"scope":"cell","type":"data","payload":"{{text}}"}""";
        var value = new string('x', frameSize - Frame("").Length);
        using var input = new MemoryStream(Encoding.UTF8.GetBytes(Frame(value)));
        await using var connection = new ScriptProtocolConnection(input, Stream.Null, frameSize + 1);

        var frame = await connection.ReadAsync(default);
        Assert.Equal(value, frame!.Payload!.GetValue<string>());
        Assert.Null(await connection.ReadAsync(default));
    }

    [Fact]
    public async Task WriteAsync_SnapshotsQueuedPayloadsAndSkipsCancelledWriters()
    {
        using var stream = new GatedStream();
        using var cancellation = new CancellationTokenSource();
        await using var connection = new ScriptProtocolConnection(stream, stream, 256);
        var payload = new JsonObject { ["value"] = 1 };

        var first = connection.WriteAsync("cell", "data", payload, default);
        var cancelled = connection.WriteAsync("cell", "data", null, cancellation.Token);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled.WaitAsync(TimeSpan.FromSeconds(5)));

        payload["value"] = 2;
        var second = connection.WriteAsync("cell", "data", payload, default);
        payload["value"] = 3;
        stream.Gate.SetResult();

        await Task.WhenAll(first, second);
        stream.Position = 0;
        Assert.Equal(1, (await connection.ReadAsync(default))!.Payload!["value"]!.GetValue<int>());
        Assert.Equal(2, (await connection.ReadAsync(default))!.Payload!["value"]!.GetValue<int>());
        Assert.Null(await connection.ReadAsync(default));
    }

    [Fact]
    public async Task WriteAsync_CancellationAfterFirstSegmentKeepsBothCellsReadable()
    {
        using var cancellation = new CancellationTokenSource();
        using var stream = new CancellingStream(cancellation);
        await using var connection = new ScriptProtocolConnection(stream, stream, 256 * 1024);
        var source = new string('x', 128 * 1024);

        await connection.WriteAsync("first", "start", new JsonObject { ["source"] = source }, cancellation.Token);
        await connection.WriteAsync("second", "start", null, default);

        stream.Position = 0;
        Assert.Equal(source, (await connection.ReadAsync(default))!.Payload!["source"]!.GetValue<string>());
        Assert.Equal("second", (await connection.ReadAsync(default))!.Scope);
    }

    private sealed class CancellingStream(CancellationTokenSource cancellation) : MemoryStream
    {
        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await base.WriteAsync(buffer, cancellationToken);
            cancellation.Cancel();
        }
    }

    private sealed class ChunkedStream(byte[] data, int chunkSize) : MemoryStream(data)
    {
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            base.ReadAsync(buffer[..Math.Min(buffer.Length, chunkSize)], cancellationToken);
    }

    private sealed class GatedStream : MemoryStream
    {
        public TaskCompletionSource Gate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await Gate.Task.WaitAsync(cancellationToken);
            await base.WriteAsync(buffer, cancellationToken);
        }
    }
}
