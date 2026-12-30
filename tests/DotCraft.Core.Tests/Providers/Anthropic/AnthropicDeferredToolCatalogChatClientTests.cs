using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class AnthropicDeferredToolCatalogChatClientTests : IDisposable
{
    private readonly IDisposable _promptCachePolicy = PromptCachePolicyScope.Use();

    public void Dispose() => _promptCachePolicy.Dispose();

    [Fact]
    public async Task RequestsPassHistoryThroughWithoutPrependingAndReactivateReferencedTools()
    {
        var registry = CreateRegistry();
        var capture = new CaptureChatClient();
        using var client = new AnthropicDeferredToolCatalogChatClient(capture, registry);
        var history = new List<ChatMessage>
        {
            new(ChatRole.User, "Look up records."),
            new(ChatRole.Tool, [new FunctionResultContent("call-1", new AIContent[] { new DeferredToolReferenceContent("fixture__LookupRecords") })])
        };

        await client.GetResponseAsync(history);

        Assert.Equal(2, capture.Calls[0].Count);
        Assert.Equal("Look up records.", capture.Calls[0][0].Text);
        Assert.Equal(["fixture__LookupRecords"], registry.GetActivatedToolNames());

        await foreach (var _ in client.GetStreamingResponseAsync(
                           [new ChatMessage(ChatRole.Assistant, "Compacted conversation summary.")]))
        {
        }

        Assert.Single(capture.Calls[1]);
        Assert.Equal("Compacted conversation summary.", capture.Calls[1][0].Text);
    }

    private static DeferredToolActivationIndex CreateRegistry()
    {
        var lookupRecords = AIFunctionFactory.Create(
            (int limit) => $"records {limit}",
            name: "LookupRecords",
            description: "Look up records.");
        var readRecord = AIFunctionFactory.Create(
            (string recordId) => recordId,
            name: "ReadRecord",
            description: "Read a record.");
        return new DeferredToolActivationIndex(
            [
                new DeferredToolEntry(lookupRecords, "fixture", "fixture"),
                new DeferredToolEntry(readRecord, "fixture", "fixture")
            ],
            DeferredToolLoadingMode.Native);
    }

    private sealed class CaptureChatClient : IChatClient
    {
        public List<IReadOnlyList<ChatMessage>> Calls { get; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Calls.Add(messages.ToList());
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "ok")));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            Calls.Add(messages.ToList());
            await Task.CompletedTask;
            yield break;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
