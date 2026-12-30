using System.Runtime.CompilerServices;
using DotCraft.Tools;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class AnthropicDeferredToolCatalogChatClient(
    IChatClient innerClient,
    DeferredToolActivationIndex registry)
    : DelegatingChatClient(innerClient)
{
    public override Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default) =>
        base.GetResponseAsync(PrepareMessages(messages), options, cancellationToken);

    public override async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await foreach (var update in base.GetStreamingResponseAsync(
                           PrepareMessages(messages),
                           options,
                           cancellationToken))
        {
            yield return update;
        }
    }

    private IReadOnlyList<ChatMessage> PrepareMessages(IEnumerable<ChatMessage> messages)
    {
        var history = messages as IReadOnlyList<ChatMessage> ?? messages.ToArray();
        registry.ActivateByName(history
            .SelectMany(static message => message.Contents)
            .OfType<FunctionResultContent>()
            .SelectMany(static result => result.Result is IEnumerable<AIContent> contents
                ? contents
                : [])
            .OfType<DeferredToolReferenceContent>()
            .Select(static reference => reference.ToolName));
        return history;
    }
}
