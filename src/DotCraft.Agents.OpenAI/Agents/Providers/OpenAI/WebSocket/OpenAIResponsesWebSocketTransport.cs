using System.Text.Json;
using ZstdSharp;

namespace DotCraft.Agents;

/// <summary>Shares upstream Responses connections across a model service's HTTP handler lifetimes.</summary>
public sealed class OpenAIResponsesWebSocketTransport : IAsyncDisposable
{
    private readonly ChatGptResponsesWebSocketPool _pool = new();
    private readonly IChatGptResponsesWebSocketConnector _connector;

    public OpenAIResponsesWebSocketTransport() : this(ClientChatGptResponsesWebSocketConnector.Instance) { }

    internal OpenAIResponsesWebSocketTransport(IChatGptResponsesWebSocketConnector connector) =>
        _connector = connector;

    public DelegatingHandler CreateHandler() =>
        new ChatGptResponsesWebSocketHandler(_pool, _connector);

    internal static readonly HttpRequestOptionsKey<Route> RouteKey = new("dotcraft.responses.upstream");

    internal sealed record Route(string SessionKey, bool Subscription, ProviderConversationState? State);

    public static void ConfigureRequest(
        HttpRequestMessage request, string sessionKey, bool subscription, ProviderConversationState? state) =>
        request.Options.Set(RouteKey, new Route(sessionKey, subscription, state));

    // Only inspect bounded native payloads. Other encodings and larger histories still travel over HTTP.
    internal static async Task<ResponsesRequestBody?> ReadBodyAsync(HttpContent content, CancellationToken cancellationToken)
    {
        const int limit = 32 * 1024 * 1024;
        var encodings = content.Headers.ContentEncoding;
        if (content.Headers.ContentLength > limit || encodings.Count > 1
            || encodings.Count == 1 && !encodings.Contains("zstd"))
            return null;

        try
        {
            // StreamContent rewinds a seekable source on its next send if buffering exceeds the limit.
            if (content.Headers.ContentLength is null)
            {
                if (content is not StreamContent)
                    return null;
                var source = await content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                if (!source.CanSeek)
                    return null;
            }
            await content.LoadIntoBufferAsync(limit, cancellationToken).ConfigureAwait(false);
            var bytes = await content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
            if (encodings.Count != 0)
            {
                var size = Decompressor.GetDecompressedSize(bytes.AsSpan());
                if (size is 0 or > limit)
                    return null;
                using var decoder = new Decompressor();
                var decoded = GC.AllocateUninitializedArray<byte>((int)size);
                if (decoder.Unwrap(bytes, decoded, 0) != decoded.Length)
                    return null;
                bytes = decoded;
            }
            var body = ResponsesRequestBody.Parse(bytes);
            if (body.InputJson.IsEmpty || body.Fields.Any(pair => pair.Key is "type" or "previous_response_id"
                || pair.Key == "background" && pair.Value.Span.SequenceEqual("true"u8)))
                return null;
            return body;
        }
        catch (Exception ex) when (ex is JsonException or ZstdException
            or HttpRequestException { HttpRequestError: HttpRequestError.ConfigurationLimitExceeded })
        {
            return null;
        }
    }

    public ValueTask DisposeAsync() => _pool.DisposeAsync();
}
