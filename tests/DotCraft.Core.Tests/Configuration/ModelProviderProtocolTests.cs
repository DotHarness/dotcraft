using DotCraft.Configuration;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Tests.Configuration;

public sealed class ModelProviderProtocolTests
{
    [Theory]
    [InlineData(null, ModelProviderProtocols.OpenAIChatCompletions)]
    [InlineData("", ModelProviderProtocols.OpenAIChatCompletions)]
    [InlineData("openai-responses", ModelProviderProtocols.OpenAIResponses)]
    [InlineData("anthropic-messages", ModelProviderProtocols.AnthropicMessages)]
    [InlineData("google-interactions", ModelProviderProtocols.GoogleInteractions)]
    public void Normalize_ReturnsCanonicalProtocol(string? protocol, string expected)
    {
        Assert.Equal(expected, ModelProviderProtocols.Normalize(protocol));
    }

    [Fact]
    public void TryNormalize_RejectsLegacyAnthropicProtocol()
    {
        Assert.False(ModelProviderProtocols.TryNormalize("anthropic", out _));
    }

    [Theory]
    [InlineData(AppConfig.DeferredLoadingStrategy.Auto, ModelProviderProtocols.OpenAIChatCompletions, "Simulated")]
    [InlineData(AppConfig.DeferredLoadingStrategy.Auto, ModelProviderProtocols.AnthropicMessages, "Native")]
    [InlineData(AppConfig.DeferredLoadingStrategy.Simulated, ModelProviderProtocols.OpenAIResponses, "Simulated")]
    [InlineData(AppConfig.DeferredLoadingStrategy.Native, ModelProviderProtocols.AnthropicMessages, "Native")]
    public void DeferredLoadingStrategy_ResolvesAtProtocolLevel(
        AppConfig.DeferredLoadingStrategy strategy,
        string protocol,
        string expected)
    {
        var mode = DeferredToolLoadingPlanner.ResolveMode(new AppConfig.DeferredLoadingConfig
        {
            Strategy = strategy
        }, protocol);

        Assert.Equal(expected, mode.ToString());
    }

    [Fact]
    public void DeferredLoadingStrategy_NativeRejectsChatCompletionsProtocol()
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            DeferredToolLoadingPlanner.ResolveMode(new AppConfig.DeferredLoadingConfig
            {
                Strategy = AppConfig.DeferredLoadingStrategy.Native
            }, ModelProviderProtocols.OpenAIChatCompletions));

        Assert.Contains($"'{ModelProviderProtocols.OpenAIResponses}'", error.Message);
        Assert.Contains($"'{ModelProviderProtocols.AnthropicMessages}'", error.Message);
    }
}
