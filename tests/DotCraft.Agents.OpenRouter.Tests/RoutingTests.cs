using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using Xunit;

namespace DotCraft.Tests.OpenRouter;

public sealed class RoutingTests
{
    [Theory]
    [InlineData("anthropic/claude-opus-5.5", "anthropic-messages")]
    [InlineData("openai/gpt-6-astra", "openai-responses")]
    [InlineData("deepseek/deepseek-chat", "openai-chat-completions")]
    public void AutoUsesAdvertisedFamilyPreference(string id, string expected)
    {
        var model = new ModelCatalogEntry { Id = id, SupportedProtocols = ["anthropic-messages", "openai-responses", "openai-chat-completions"] };
        Assert.Equal(expected, OpenRouterModelCatalog.SelectProtocol(model, "auto"));
        Assert.Equal("openai-chat-completions", OpenRouterModelCatalog.SelectProtocol(model, "openai-chat-completions"));
        model.SupportedProtocols = ["openai-chat-completions"];
        Assert.Equal("openai-chat-completions", OpenRouterModelCatalog.SelectProtocol(model, "auto"));
        Assert.Throws<ArgumentException>(() => OpenRouterModelCatalog.SelectProtocol(model, "anthropic-messages"));
    }

    internal const string TestCatalog = """
        {"data":[
          {"id":"anthropic/claude-opus-5.5","name":"Test Claude","created":1,"architecture":{"input_modalities":["text"],"output_modalities":["text"]},"supported_parameters":["tools","reasoning"],"endpoints":["/api/v1/messages","/api/v1/chat/completions","/api/v1/responses"],"context_length":1000000,"top_provider":{"context_length":1000000,"max_completion_tokens":32000},"reasoning":{"mandatory":true,"supported_efforts":["low","medium","high","xhigh","max"],"default_effort":"medium"},"pricing":{"prompt":"0.000004","completion":"0.00002"}},
          {"id":"openai/test-gpt","name":"Test GPT","created":1,"architecture":{"input_modalities":["text"],"output_modalities":["text"]},"supported_parameters":["tools","reasoning"],"endpoints":["/api/v1/responses","/api/v1/chat/completions"],"context_length":400000,"top_provider":{"context_length":400000,"max_completion_tokens":32000},"reasoning":{"mandatory":false,"supported_efforts":["medium","high"],"default_effort":"medium"},"pricing":{"prompt":"0.000001","completion":"0.000002"}},
          {"id":"google/test-gemini","name":"Test Gemini","created":1,"architecture":{"input_modalities":["text"],"output_modalities":["text"]},"supported_parameters":["tools"],"endpoints":["/api/v1/messages","/api/v1/chat/completions"],"context_length":1000000,"top_provider":{"context_length":1000000,"max_completion_tokens":32000},"pricing":{"prompt":"0.000001","completion":"0.000002"}}
        ]}
        """;

    internal static EffectiveModelRuntime Runtime() => new("test", "", "auto", "OpenRouter", "test-key",
        OpenRouterModelCatalog.DefaultEndpoint, 20, null, new())
        { BackendId = "openrouter", ConfiguredProtocol = "auto", ConfiguredEndPoint = OpenRouterModelCatalog.DefaultEndpoint };
    internal static OpenRouterProvider Create(EffectiveModelRuntime? runtime = null, HttpClient? http = null, IProviderCredentialStore? credentials = null) =>
        new(new ModelBackendContext(runtime ?? Runtime(), credentials ?? new Credentials(), CancellationToken.None), catalogClient: http);
    internal static async Task<OpenRouterProvider> CreateWithCatalogAsync(EffectiveModelRuntime runtime, string? catalogJson = null)
    {
        using var http = new HttpClient(new CatalogTests.Replies((_, _) => CatalogTests.Reply(catalogJson ?? TestCatalog)));
        var provider = Create(runtime, http);
        Assert.True((await provider.FetchModelsAsync(runtime, default)).Success);
        return provider;
    }

    internal sealed class Credentials : IProviderCredentialStore
    {
        internal JsonElement? Value;
        public Task<JsonElement?> ReadAsync(CancellationToken ct) => Task.FromResult(Value);
        public async Task<JsonElement?> ModifyAsync(Func<JsonElement?, CancellationToken, Task<JsonElement?>> update, CancellationToken ct)
        { var value = await update(Value, ct); ct.ThrowIfCancellationRequested(); return Value = value; }
        public Task DeleteAsync(CancellationToken ct) { Value = null; return Task.CompletedTask; }
    }
}
