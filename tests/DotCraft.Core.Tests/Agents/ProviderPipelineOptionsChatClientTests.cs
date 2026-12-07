using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class ProviderPipelineOptionsChatClientTests
{
    [Theory]
    [InlineData(true, "high")]
    [InlineData(false, null)]
    public async Task Streaming_marks_the_effort_only_when_the_model_has_effort_levels(bool selectable, string? expected)
    {
        var runtime = new EffectiveModelRuntime(
            "test", "test-model", ModelProviderProtocols.OpenAIResponses, "test", "test-key",
            ModelProviderDefaults.DefaultOpenAIEndpoint, 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses))
        {
            ModelMetadata = new ModelCatalogEntry
            {
                Id = "test-model",
                Reasoning = new ModelReasoningSupport(true,
                    selectable ? [ProviderReasoningEffort.Low, ProviderReasoningEffort.High] : [],
                    ProviderReasoningEffort.Medium)
            }
        };
        using var client = new ProviderPipelineOptionsChatClient(new OneUpdateChatClient(),
            new ProviderPipelineOptions(runtime, "high", null, true, "Standard", false, null));

        var updates = new List<ChatResponseUpdate>();
        await foreach (var update in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
            updates.Add(update);

        Assert.Equal(expected, TokenUsageRequestMetadata.TryGetReasoningEffort(updates.Single()));
    }

    private sealed class OneUpdateChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
