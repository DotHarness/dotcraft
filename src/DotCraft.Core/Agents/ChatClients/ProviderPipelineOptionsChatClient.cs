using System.Runtime.CompilerServices;
using DotCraft.Configuration;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class ProviderPipelineOptionsChatClient(
    IChatClient innerClient,
    ProviderPipelineOptions pipelineOptions) : DelegatingChatClient(innerClient)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        using var scope = ProviderPipelineOptionsScope.Push(pipelineOptions);
        return await base.GetResponseAsync(Project(messages), ProviderReasoningOptions.ApplyDefaults(options, pipelineOptions), cancellationToken).ConfigureAwait(false);
    }

    public override async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        using var scope = ProviderPipelineOptionsScope.Push(pipelineOptions);
        var prepared = ProviderReasoningOptions.ApplyDefaults(options, pipelineOptions);
        var reasoningEffort = pipelineOptions.Runtime.ModelMetadata?.Reasoning is { SupportedEfforts.Count: 0 }
            ? null
            : ProviderReasoningOptions.Resolve(prepared)?.ToToken();
        await foreach (var update in base.GetStreamingResponseAsync(Project(messages), prepared, cancellationToken)
                           .WithCancellation(cancellationToken).ConfigureAwait(false))
        {
            if (reasoningEffort is not null)
            {
                TokenUsageRequestMetadata.MarkReasoningEffort(update, reasoningEffort);
                reasoningEffort = null;
            }
            yield return update;
        }
    }

    private IReadOnlyList<ChatMessage> Project(IEnumerable<ChatMessage> messages) =>
        ProviderMessageProjection.Project(
            messages as IReadOnlyList<ChatMessage> ?? messages.ToArray(),
            new ProviderMessageOrigin(pipelineOptions.Runtime.ProviderId, pipelineOptions.Runtime.Protocol, pipelineOptions.Runtime.Model));
}
