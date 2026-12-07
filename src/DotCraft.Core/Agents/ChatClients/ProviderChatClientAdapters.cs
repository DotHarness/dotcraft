using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal static class ProviderChatClientAdapters
{
    public static IChatClient CreateRequestAdaptedClient(
        IChatClient innerClient,
        AppConfig config,
        EffectiveModelRuntime runtime,
        AppConfig.ReasoningConfig? reasoningConfig = null,
        bool useDefaultReasoning = true,
        ModelRequestEvents? events = null,
        string? threadId = null,
        string? originChannel = null)
    {
        _ = useDefaultReasoning;
        return new ProviderPipelineOptionsChatClient(
            new ModelCallTelemetryChatClient(
                innerClient, config, runtime, ProviderRequestKind.Compaction, events, threadId, originChannel),
            CreatePipelineOptions(
                runtime,
                reasoningConfig ?? config.Reasoning,
                ResolveRequestSpeed(config, runtime, config.Speed),
                config.PromptCaching));
    }

    public static void UseProviderAdapters(
        ChatClientBuilder builder,
        AppConfig config,
        EffectiveModelRuntime runtime,
        AppConfig.ReasoningConfig? reasoningConfig,
        InferenceSpeed speed,
        AppConfig.PromptCachingConfig promptCaching,
        bool useDefaultReasoning = true)
    {
        ArgumentNullException.ThrowIfNull(builder);
        if (runtime.BackendId is null || runtime.IsBuiltInBackend)
            UseFlatToolIdentity(builder, runtime.Protocol);

        _ = useDefaultReasoning;
        builder.Use(innerClient => new ProviderPipelineOptionsChatClient(
            innerClient,
            CreatePipelineOptions(
                runtime,
                reasoningConfig ?? config.Reasoning,
                ResolveRequestSpeed(config, runtime, speed),
                promptCaching)));
    }

    public static void UseProviderAdapters(
        ChatClientBuilder builder,
        AppConfig config,
        string? protocol,
        string? model,
        string? endpoint,
        int? maxOutputTokens,
        AppConfig.ReasoningConfig? reasoningConfig,
        InferenceSpeed speed,
        AppConfig.PromptCachingConfig promptCaching,
        bool useDefaultReasoning = true,
        bool removesUnsupportedOAuthResponsesFields = false)
    {
        _ = removesUnsupportedOAuthResponsesFields;
        var normalizedProtocol = NormalizeProtocolOrNull(protocol);
        if (normalizedProtocol == null)
            return;

        var runtime = new EffectiveModelRuntime(
            "request",
            model ?? string.Empty,
            normalizedProtocol,
            "request",
            string.Empty,
            endpoint ?? string.Empty,
            config.NetworkTimeoutSeconds,
            maxOutputTokens,
            ModelProviderCapabilities.ForProtocol(normalizedProtocol));
        UseProviderAdapters(
            builder,
            config,
            runtime,
            reasoningConfig,
            speed,
            promptCaching,
            useDefaultReasoning);
    }

    private static void UseFlatToolIdentity(ChatClientBuilder builder, string protocol)
    {
        var normalized = NormalizeProtocolOrNull(protocol);
        if (normalized != null && !ModelProviderProtocols.IsOpenAIResponses(normalized))
            builder.Use(innerClient => new FlatToolIdentityChatClient(innerClient));
    }

    private static InferenceSpeed ResolveRequestSpeed(
        AppConfig config,
        EffectiveModelRuntime runtime,
        InferenceSpeed speed)
    {
        if (speed == InferenceSpeed.Standard || runtime.BackendId is not null)
            return InferenceSpeed.Standard;
        // ChatGPT tiers come from the account catalog, which the provider checks per request.
        if (runtime.IsChatGptOAuth)
            return speed;
        return speed == InferenceSpeed.Fast && ModelCatalog.SupportsFast(config, runtime.Protocol, runtime.Model)
            ? InferenceSpeed.Fast
            : InferenceSpeed.Standard;
    }

    private static ProviderPipelineOptions CreatePipelineOptions(
        EffectiveModelRuntime runtime,
        AppConfig.ReasoningConfig reasoning,
        InferenceSpeed speed,
        AppConfig.PromptCachingConfig promptCaching) =>
        new(
            runtime,
            reasoning.Effort.ToProviderEffort().ToString(),
            reasoning.Output.ToString(),
            reasoning.Enabled,
            speed.ToString(),
            promptCaching.ShouldApply(runtime.Model),
            promptCaching.Ttl);

    private static string? NormalizeProtocolOrNull(string? protocol)
    {
        try { return ModelProviderProtocols.Normalize(protocol); }
        catch (ArgumentException) { return null; }
    }
}
