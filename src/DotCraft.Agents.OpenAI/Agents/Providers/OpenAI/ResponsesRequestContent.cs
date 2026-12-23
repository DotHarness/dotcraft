using System.ClientModel;
using ZstdSharp;
using ZstdSharp.Unsafe;

namespace DotCraft.Agents;

internal sealed class ResponsesRequestContent(ReadOnlyMemory<byte> body, bool zstd = false) : BinaryContent
{
    private const int MaxWindowLog = 20;

    private ReadOnlyMemory<byte>? _compressed;

    public ReadOnlyMemory<byte> Body { get; } = body;

    // Only an HTTP send reads the wire bytes, so a request carried by a WebSocket is never compressed.
    private ReadOnlyMemory<byte> Wire => zstd ? _compressed ??= Compress(Body.Span) : Body;

    public static ReadOnlyMemory<byte> ReadBody(BinaryContent content, CancellationToken cancellationToken)
    {
        if (content is ResponsesRequestContent responses)
            return responses.Body;
        using var stream = CreateBuffer(content);
        content.WriteTo(stream, cancellationToken);
        return Written(stream);
    }

    public static async ValueTask<ReadOnlyMemory<byte>> ReadBodyAsync(
        BinaryContent content,
        CancellationToken cancellationToken)
    {
        if (content is ResponsesRequestContent responses)
            return responses.Body;
        using var stream = CreateBuffer(content);
        await content.WriteToAsync(stream, cancellationToken).ConfigureAwait(false);
        return Written(stream);
    }

    public override bool TryComputeLength(out long length)
    {
        length = Wire.Length;
        return true;
    }

    public override void WriteTo(Stream stream, CancellationToken cancellationToken = default) =>
        stream.Write(Wire.Span);

    public override Task WriteToAsync(Stream stream, CancellationToken cancellationToken = default) =>
        stream.WriteAsync(Wire, cancellationToken).AsTask();

    public override void Dispose()
    {
    }

    private static MemoryStream CreateBuffer(BinaryContent content) =>
        content.TryComputeLength(out var length) ? new MemoryStream(checked((int)length)) : new MemoryStream();

    private static ReadOnlyMemory<byte> Written(MemoryStream stream) =>
        stream.GetBuffer().AsMemory(0, (int)stream.Length);

    private static ReadOnlyMemory<byte> Compress(ReadOnlySpan<byte> body)
    {
        using var compressor = new Compressor(3);
        // Larger default windows can make the subscription backend reject inline-image requests.
        compressor.SetParameter(ZSTD_cParameter.ZSTD_c_windowLog, MaxWindowLog);
        return compressor.Wrap(body).ToArray();
    }
}
