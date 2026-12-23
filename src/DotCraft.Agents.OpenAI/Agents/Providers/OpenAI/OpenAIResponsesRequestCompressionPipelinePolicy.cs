using System.ClientModel.Primitives;
using System.Security.Cryptography;
using System.Text.Json;

namespace DotCraft.Agents;

/// <summary>
/// Applies Zstandard request encoding to ChatGPT OAuth Responses sampling requests.
/// </summary>
internal sealed class OpenAIResponsesRequestCompressionPipelinePolicy : PipelinePolicy
{
    internal const string ContentEncodingHeader = "Content-Encoding";
    internal const string ZstdContentEncoding = "zstd";

    public override void Process(
        PipelineMessage message,
        IReadOnlyList<PipelinePolicy> pipeline,
        int currentIndex)
    {
        Compress(message);
        ProcessNext(message, pipeline, currentIndex);
    }

    public override async ValueTask ProcessAsync(
        PipelineMessage message,
        IReadOnlyList<PipelinePolicy> pipeline,
        int currentIndex)
    {
        await CompressAsync(message).ConfigureAwait(false);
        await ProcessNextAsync(message, pipeline, currentIndex).ConfigureAwait(false);
    }

    internal static bool Compress(PipelineMessage message)
    {
        if (!ShouldCompress(message.Request.Uri))
            return false;

        ValidateRequest(message);
        SetCompressedContent(
            message, ResponsesRequestContent.ReadBody(message.Request.Content!, message.CancellationToken));
        return true;
    }

    internal static async ValueTask<bool> CompressAsync(PipelineMessage message)
    {
        if (!ShouldCompress(message.Request.Uri))
            return false;

        ValidateRequest(message);
        SetCompressedContent(
            message,
            await ResponsesRequestContent.ReadBodyAsync(message.Request.Content!, message.CancellationToken)
                .ConfigureAwait(false));
        return true;
    }

    internal static bool TryGetOriginalBody(
        PipelineMessage message,
        out BinaryData? body,
        out string? sha256)
    {
        if (message.Request.Content is ResponsesRequestContent content
            && message.Request.Headers.TryGetValue(ContentEncodingHeader, out _))
        {
            body = BinaryData.FromBytes(content.Body);
            sha256 = Convert.ToHexString(SHA256.HashData(content.Body.Span)).ToLowerInvariant();
            return true;
        }

        body = null;
        sha256 = null;
        return false;
    }

    private static void ValidateRequest(PipelineMessage message)
    {
        if (message.Request.Content is null)
            throw new InvalidOperationException("Responses request must contain a JSON body.");

        if (message.Request.Headers.TryGetValue(ContentEncodingHeader, out var contentEncoding))
        {
            throw new InvalidOperationException(
                $"Responses request body must be unencoded before compression; found '{contentEncoding}'.");
        }
    }

    private static bool ShouldCompress(Uri? uri) =>
        OpenAIResponsesLitePipelinePath.IsStreamingResponses(uri);

    private static void SetCompressedContent(PipelineMessage message, ReadOnlyMemory<byte> body)
    {
        var reader = new Utf8JsonReader(body.Span);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            throw new InvalidDataException("Responses request body must be a JSON object.");

        message.Request.Content = new ResponsesRequestContent(body, zstd: true);
        message.Request.Headers.Set(ContentEncodingHeader, ZstdContentEncoding);
    }
}
