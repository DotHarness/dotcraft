using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using ModelPreference = DotCraft.Configuration.ModelPreference;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class AnthropicClientProviderTests
{
    [Fact]
    public void GetAnthropicClient_CacheKeyIncludesNetworkTimeout()
    {
        var provider = new AnthropicClientProvider();
        var baseRuntime = Runtime(ModelProviderProtocols.AnthropicMessages, networkTimeoutSeconds: 600);
        var sameRuntime = Runtime(ModelProviderProtocols.AnthropicMessages, networkTimeoutSeconds: 600);
        var differentTimeoutRuntime = Runtime(ModelProviderProtocols.AnthropicMessages, networkTimeoutSeconds: 900);

        var first = provider.GetAnthropicClient(baseRuntime);
        var same = provider.GetAnthropicClient(sameRuntime);
        var differentTimeout = provider.GetAnthropicClient(differentTimeoutRuntime);

        Assert.Same(first, same);
        Assert.NotSame(first, differentTimeout);
    }

    [Fact]
    public void GetAnthropicClient_LeavesRetriesAndStreamIdleTimeoutToTheHost()
    {
        var provider = new AnthropicClientProvider();

        var client = provider.GetAnthropicClient(Runtime(ModelProviderProtocols.AnthropicMessages));

        Assert.Equal(0, client.MaxRetries);
        Assert.Equal(Timeout.InfiniteTimeSpan, client.StreamIdleTimeout);
    }

    [Fact]
    public void GetAnthropicClient_RejectsNonAnthropicProtocolMissingApiKeyAndInvalidEndpoint()
    {
        var provider = new AnthropicClientProvider();

        Assert.Throws<ArgumentException>(() => provider.GetAnthropicClient(Runtime(ModelProviderProtocols.OpenAI)));
        Assert.Throws<ArgumentException>(() => provider.GetAnthropicClient(Runtime(ModelProviderProtocols.AnthropicMessages) with { ApiKey = " " }));
        Assert.Throws<ArgumentException>(() => provider.GetAnthropicClient(Runtime(ModelProviderProtocols.AnthropicMessages) with { EndPoint = "not a uri" }));
    }

    [Fact]
    public void ResolveMainRuntime_UsesAnthropicDefaultEndpoint()
    {
        var config = new AppConfig
        {
            ProviderId = "anthropic-main",
            ProviderPreferences = new() { ["anthropic-main"] = new ModelPreference { Model = "claude-sonnet-4-5" } },
            Providers =
            {
                ["anthropic-main"] = new AppConfig.ModelProviderConfig
                {
                    Protocol = ModelProviderProtocols.AnthropicMessages,
                    ApiKey = "sk-ant-test"
                }
            }
        };

        var runtime = ModelProviderResolver.ResolveMain(config);

        Assert.Equal(ModelProviderDefaults.DefaultAnthropicEndpoint, runtime.EndPoint);
        Assert.Equal(600, runtime.NetworkTimeoutSeconds);
    }

    [Fact]
    public void CreateChatClient_RegistersPauseTurnContinuationPolicy()
    {
        var provider = new AnthropicClientProvider();
        using var client = provider.CreateChatClient(Runtime(ModelProviderProtocols.AnthropicMessages));

        var policy = Assert.IsAssignableFrom<IProviderManagedContinuationPolicy>(
            client.GetService(typeof(IProviderManagedContinuationPolicy)));
        var paused = new ChatResponse([new ChatMessage(ChatRole.Assistant, "partial")])
        {
            FinishReason = new ChatFinishReason("pause_turn")
        };

        Assert.Equal(5, policy.MaximumContinuations);
        Assert.True(policy.ShouldContinue(paused));
    }

    private static EffectiveModelRuntime Runtime(string protocol, int networkTimeoutSeconds = 600) => new(
        ProviderId: protocol,
        Model: "model-a",
        Protocol: protocol,
        DisplayName: protocol,
        ApiKey: "sk-test",
        EndPoint: protocol == ModelProviderProtocols.AnthropicMessages
            ? "https://api.anthropic.com"
            : "https://example.test/v1",
        NetworkTimeoutSeconds: networkTimeoutSeconds,
        MaxOutputTokens: null,
        ModelProviderCapabilities.ForProtocol(protocol));
}
