using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Contributions;
using Xunit;

namespace DotCraft.Tests.OpenRouter;

public sealed class RuntimeTests
{
    [Fact]
    public async Task OneInstanceResolvesModelProtocolsBeforeCoreDefaultsAndCompaction()
    {
        var stateDir = Directory.CreateTempSubdirectory();
        try
        {
            var seedRuntime = RoutingTests.Runtime() with
            {
                ProviderId = "router",
                ApiKey = "test",
                ProviderStateDirectory = stateDir.FullName
            };
            await RoutingTests.CreateWithCatalogAsync(seedRuntime);

            var registry = new ContributionRegistry();
            using var resolver = new ModelBackendResolver(new ModelProviderRegistry([]), registry, stateDir.FullName, [new OpenRouterBackend()]);
            var config = new AppConfig
            {
                RuntimeResolver = resolver,
                GlobalConfigPath = Path.Combine(stateDir.FullName, "config.json"),
                ProviderId = "router",
                Providers = new()
                { ["router"] = new() { BackendId = "openrouter", ApiKey = "test", Protocol = "auto" } }
            };
            var claude = ModelProviderResolver.ResolveMain(config, "router", "anthropic/claude-opus-5.5");
            var gpt = ModelProviderResolver.ResolveMain(config, "router", "openai/test-gpt");
            Assert.Equal("anthropic-messages", claude.Protocol);
            Assert.Equal("openai-responses", gpt.Protocol);
            Assert.True(claude.Capabilities.NativeDeferredToolLoading);
            Assert.False(gpt.Capabilities.NativeDeferredToolLoading);
            var anthropicRouteConfig = new AppConfig
            {
                RuntimeResolver = resolver,
                GlobalConfigPath = Path.Combine(stateDir.FullName, "config.json"),
                ProviderId = "router",
                Providers = new()
                { ["router"] = new() { BackendId = "openrouter", ApiKey = "test", Protocol = "anthropic-messages" } }
            };
            var gemini = ModelProviderResolver.ResolveMain(anthropicRouteConfig, "router", "google/test-gemini");
            Assert.Equal("anthropic-messages", gemini.Protocol);
            Assert.False(gemini.Capabilities.NativeDeferredToolLoading);
            Assert.Equal(claude, resolver.Normalize(claude));
            Assert.Same(resolver.Resolve(claude), resolver.Resolve(gpt));
            var preference = ModelPreferenceRules.CreateDefault(config, "router", claude.Model);
            Assert.True(preference.Reasoning.Enabled);
            Assert.Equal(ModelReasoningEffort.Medium, preference.Reasoning.Effort);
            Assert.NotNull(ModelPreferenceRules.ValidateReasoning(config, "router", claude.Model, new() { Enabled = false }));
            Assert.Equal(1_000_000, ModelCatalog.ResolveCompactionConfig(config, claude.Model, claude.ModelMetadata!.ContextWindow).ContextWindow);
            Assert.Throws<InvalidOperationException>(() => registry.Add<IModelBackendSource>(new Source()));
            Assert.Single(resolver.GetBackends());
        }
        finally
        {
            stateDir.Delete(recursive: true);
        }
    }

    [Fact]
    public void RemoteProviderKeepsTheServiceThinkingBindingOverride()
    {
        var model = new ModelCatalogEntry
        {
            Id = "anthropic/claude-opus-5.5",
            SupportedProtocols = ["anthropic-messages"],
            Reasoning = new(false, [ProviderReasoningEffort.Medium], ProviderReasoningEffort.Medium, true)
        };
        var adaptation = new ProviderRequestAdaptation(false, false,
            new() { ThinkingType = "adaptive", SupportsThinkingBlockBinding = false }, null, model, "anthropic-messages");
        var runtime = RoutingTests.Runtime() with
        {
            Model = model.Id,
            IsRemote = true,
            RemoteModels = new Dictionary<string, ProviderRequestAdaptation> { [model.Id] = adaptation }
        };

        var selected = RoutingTests.Create(runtime).ResolveRuntime(runtime);

        Assert.Equal("anthropic-messages", selected.Protocol);
        Assert.Equal(false, selected.RequestAdaptation?.AnthropicThinking?.SupportsThinkingBlockBinding);
    }

    private sealed class Source : IModelBackendSource
    {
        public IModelBackend Backend { get; } = new OpenRouterBackend();
    }
}
