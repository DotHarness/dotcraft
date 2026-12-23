using System.ClientModel.Primitives;
using DotCraft.Auth.OpenAI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Agents;

/// <summary>
/// Canonicalizes Responses requests and applies OAuth body metadata before transport.
/// </summary>
internal sealed class OpenAIResponsesRequestBodyCanonicalizationPipelinePolicy(
    string? installationId = null,
    ILogger? logger = null) : PipelinePolicy
{
    private const string ResponsesPathSuffix = "/responses";
    private int _mismatchWarningLogged;

    public override void Process(PipelineMessage message, IReadOnlyList<PipelinePolicy> pipeline, int currentIndex)
    {
        if (ShouldPatch(message))
            RewriteRequestContent(message);
        ProcessNext(message, pipeline, currentIndex);
    }

    public override async ValueTask ProcessAsync(
        PipelineMessage message,
        IReadOnlyList<PipelinePolicy> pipeline,
        int currentIndex)
    {
        if (ShouldPatch(message))
            await RewriteRequestContentAsync(message).ConfigureAwait(false);
        await ProcessNextAsync(message, pipeline, currentIndex).ConfigureAwait(false);
    }

    private static bool ShouldPatch(PipelineMessage message)
    {
        var uri = message.Request.Uri;
        if (uri is null)
            return false;

        return uri.AbsolutePath.EndsWith(ResponsesPathSuffix, StringComparison.Ordinal);
    }

    private void RewriteRequestContent(PipelineMessage message)
    {
        if (message.Request.Content == null)
            return;

        RewriteRequestContent(
            message, ResponsesRequestContent.ReadBody(message.Request.Content, message.CancellationToken));
    }

    private async ValueTask RewriteRequestContentAsync(PipelineMessage message)
    {
        if (message.Request.Content == null)
            return;

        RewriteRequestContent(
            message,
            await ResponsesRequestContent.ReadBodyAsync(message.Request.Content, message.CancellationToken)
                .ConfigureAwait(false));
    }

    private void RewriteRequestContent(PipelineMessage message, ReadOnlyMemory<byte> original)
    {
        ReadOnlyMemory<byte>? rewritten;
        if (string.IsNullOrWhiteSpace(installationId))
        {
            rewritten = OpenAIResponsesRequestBodyCanonicalizer.Canonicalize(original);
        }
        else
        {
            var snapshot = OpenAIResponsesCodexMetadata.GetOrCreateSnapshot(message, installationId);
            var result = OpenAIResponsesRequestBodyCanonicalizer.RewriteOAuthRequest(
                original,
                OpenAIResponsesCodexMetadata.BuildClientMetadata(snapshot));
            rewritten = result.Body;
            if (rewritten != null && result.InstallationIdMismatch
                && Interlocked.Exchange(ref _mismatchWarningLogged, 1) == 0)
            {
                logger?.LogWarning(
                    "Overwriting mismatched Responses client_metadata {InstallationIdHeader} with the local ChatGPT OAuth installation id.",
                    OpenAIAuthConstants.InstallationIdHeader);
            }
        }

        message.Request.Content = new ResponsesRequestContent(rewritten ?? original);
    }
}
