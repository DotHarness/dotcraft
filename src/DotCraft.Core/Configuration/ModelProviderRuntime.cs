namespace DotCraft.Configuration;

public static partial class ModelProviderResolver
{
    public const string MissingProviderMessage = "Create or select a model provider.";

    public static EffectiveModelRuntime ResolveMain(
        AppConfig config,
        string? providerIdOverride = null,
        string? modelOverride = null)
    {
        ArgumentNullException.ThrowIfNull(config);

        var provider = ResolveProvider(config, providerIdOverride);
        var model = string.IsNullOrWhiteSpace(modelOverride)
            ? ResolveConfiguredModel(config, provider.ProviderId)
            : modelOverride;

        if (string.IsNullOrWhiteSpace(model))
            throw new ArgumentException("Model must be configured.", nameof(config));

        var modelId = model.Trim();
        var selected = provider with
        {
            Model = modelId,
            RequestAdaptation = config.Providers[provider.ProviderId].RemoteModels?.GetValueOrDefault(modelId)
        };
        return config.RuntimeResolver?.Normalize(selected) ?? selected;
    }

    public static EffectiveModelRuntime ResolveSubAgent(
        AppConfig config,
        string effectiveMainProviderId,
        string effectiveMainModel)
    {
        var preference = SubAgentModelPreference.Find(config.SubAgent.ProviderPreferences, effectiveMainProviderId);
        return preference == null
            ? ResolveMain(config, effectiveMainProviderId, effectiveMainModel)
            : ResolveMain(config, preference.ProviderId, preference.Model);
    }

    internal static string? ResolveConfiguredModel(AppConfig config, string? providerId = null)
    {
        ArgumentNullException.ThrowIfNull(config);
        var effectiveProviderId = NormalizeProviderId(providerId);
        if (string.IsNullOrWhiteSpace(effectiveProviderId))
            effectiveProviderId = NormalizeProviderId(config.ProviderId);
        return string.IsNullOrWhiteSpace(effectiveProviderId)
            ? null
            : ModelPreferenceRules.Find(config.ProviderPreferences, effectiveProviderId)?.Model;
    }

    /// <summary>Resolves the complete MainAgent preference for a provider.</summary>
    public static ModelPreference ResolveMainPreference(AppConfig config, string? providerId = null)
    {
        ArgumentNullException.ThrowIfNull(config);
        var runtime = ResolveProvider(config, providerId);
        var preference = ModelPreferenceRules.Find(config.ProviderPreferences, runtime.ProviderId);
        if (preference is null)
            throw new ArgumentException("Model must be configured.", nameof(config));
        return ModelPreferenceRules.Normalize(config, runtime.ProviderId, preference);
    }

    /// <summary>ChatGPT sign-in is only checked at request time, so it counts as usable here.</summary>
    public static bool IsProviderUsable(AppConfig config, string? providerId)
    {
        ArgumentNullException.ThrowIfNull(config);
        var id = NormalizeProviderId(providerId);
        if (id == null || !config.Providers.TryGetValue(id, out var provider))
            return false;
        if (provider.RemoteAuthentication != null)
            return provider.RemoteAuthentication.IsAuthenticated;
        if (config.ModelService is not null || !string.IsNullOrWhiteSpace(provider.BackendId))
            return true;
        return ModelProviderAuthMethods.Normalize(provider.AuthMethod ?? ModelProviderAuthMethods.ApiKey) == ModelProviderAuthMethods.ChatGptOAuth
            || !string.IsNullOrWhiteSpace(provider.ApiKey);
    }

    public static EffectiveModelRuntime ResolveProvider(AppConfig config, string? providerIdOverride = null)
    {
        ArgumentNullException.ThrowIfNull(config);

        var providerId = NormalizeProviderId(providerIdOverride);
        if (string.IsNullOrWhiteSpace(providerId))
            providerId = NormalizeProviderId(config.ProviderId);

        if (string.IsNullOrWhiteSpace(providerId))
            throw new ModelProviderConfigurationException(
                ModelCatalogErrorCode.ProviderNotConfigured,
                MissingProviderMessage);

        if (TryResolveExplicitProvider(config, providerId, out var explicitRuntime))
            return explicitRuntime;

        throw new ModelProviderConfigurationException(
            ModelCatalogErrorCode.ProviderNotConfigured,
            $"Model provider '{providerId}' is not configured. {MissingProviderMessage}");
    }

    public static bool IsBackendProvider(AppConfig config, string? providerId) =>
        providerId is not null
        && config.Providers.TryGetValue(providerId, out var provider)
        && !string.IsNullOrWhiteSpace(provider.BackendId);

    public static bool ResolveImageGenerationSupport(AppConfig.ModelProviderConfig provider)
    {
        ArgumentNullException.ThrowIfNull(provider);
        return provider.SupportsImageGeneration ?? ResolveOpenAIHostedCapabilityDefault(provider);
    }

    public static bool ResolveTranscriptionSupport(AppConfig.ModelProviderConfig provider) =>
        string.IsNullOrWhiteSpace(provider.BackendId)
        && (ResolveOpenAIHostedCapabilityDefault(provider)
            || ModelProviderProtocols.IsGoogleInteractions(provider.Protocol)
            && ModelProviderDefaults.IsOfficialGoogleEndpoint(provider.EndPoint));

    public static bool ResolveFreeformToolSupport(AppConfig.ModelProviderConfig provider)
    {
        ArgumentNullException.ThrowIfNull(provider);
        return provider.SupportsFreeformTools ?? (provider.BackendId is null && ResolveOpenAIHostedCapabilityDefault(provider));
    }

    public static string? ResolveWebSearchBackend(AppConfig.ModelProviderConfig provider)
    {
        if (provider.BackendId is not null) return null;
        if (provider.RemoteAuthentication is not null && provider.RemoteWebSearchBackend != ProviderWebSearchBackend.DeepSeek)
            return null;

        return ProviderWebSearchBackend.Resolve(provider.EndPoint, provider.AuthMethod);
    }

    private static bool ResolveOpenAIHostedCapabilityDefault(AppConfig.ModelProviderConfig provider)
    {
        var configuredAuthMethod = string.IsNullOrWhiteSpace(provider.AuthMethod)
            ? ModelProviderAuthMethods.ApiKey
            : provider.AuthMethod.Trim();
        var authMethod = ModelProviderAuthMethods.Normalize(configuredAuthMethod);
        var protocol = ModelProviderProtocols.Normalize(provider.Protocol);

        if (authMethod == ModelProviderAuthMethods.ChatGptOAuth && ModelProviderProtocols.IsOpenAIProtocol(protocol))
            protocol = ModelProviderProtocols.OpenAIResponses;

        var endpoint = NormalizeEndpoint(protocol, provider.EndPoint, authMethod);
        return DefaultSupportsOpenAIHostedCapability(protocol, endpoint, configuredAuthMethod);
    }

    public static bool DefaultSupportsOpenAIHostedCapability(string protocol, string endpoint, string authMethod)
    {
        var configuredAuthMethod = string.IsNullOrWhiteSpace(authMethod)
            ? ModelProviderAuthMethods.ApiKey
            : authMethod.Trim();

        if (ModelProviderAuthMethods.IsChatGptOAuth(configuredAuthMethod))
            return true;

        if (!string.Equals(configuredAuthMethod, ModelProviderAuthMethods.ApiKey, StringComparison.OrdinalIgnoreCase))
            return false;

        if (!ModelProviderProtocols.IsOpenAIProtocol(protocol))
            return false;

        return ModelProviderDefaults.IsOfficialOpenAIEndpoint(endpoint);
    }

    private static string? NormalizeProviderId(string? providerId)
    {
        var trimmed = providerId?.Trim();
        return string.IsNullOrWhiteSpace(trimmed) ? null : trimmed;
    }

    private static bool TryResolveExplicitProvider(
        AppConfig config,
        string providerId,
        out EffectiveModelRuntime runtime)
    {
        if (config.Providers.TryGetValue(providerId, out var provider))
        {
            if (!string.IsNullOrWhiteSpace(provider.BackendId))
            {
                runtime = ResolveBackendConfiguration(config, providerId, provider);
                return true;
            }
            var configuredAuthMethod = string.IsNullOrWhiteSpace(provider.AuthMethod)
                ? ModelProviderAuthMethods.ApiKey
                : provider.AuthMethod.Trim();
            var authMethod = ModelProviderAuthMethods.Normalize(configuredAuthMethod);
            var protocol = ModelProviderProtocols.Normalize(provider.Protocol);

            if (authMethod == ModelProviderAuthMethods.ChatGptOAuth)
            {
                if (!ModelProviderProtocols.IsOpenAIProtocol(protocol))
                {
                    throw new ModelProviderConfigurationException(
                        ModelCatalogErrorCode.UnsupportedProtocol,
                        $"Provider '{providerId}' uses chatgptOAuth but its protocol '{protocol}' is not OpenAI-compatible.");
                }
                protocol = ModelProviderProtocols.OpenAIResponses;
            }

            var endPoint = NormalizeEndpoint(protocol, provider.EndPoint, authMethod);
            var timeout = Math.Max(1, provider.NetworkTimeoutSeconds ?? config.NetworkTimeoutSeconds);
            var maxOutputTokens = NormalizePositiveNullable(provider.MaxOutputTokens);
            var streamMaxRetries = NormalizeStreamMaxRetries(provider.StreamMaxRetries);
            var streamIdleTimeoutMs = NormalizeStreamIdleTimeoutMs(provider.StreamIdleTimeoutMs);
            var hostedCapabilityDefault = DefaultSupportsOpenAIHostedCapability(protocol, endPoint, configuredAuthMethod);
            var supportsImageGeneration = provider.SupportsImageGeneration ?? hostedCapabilityDefault;
            var supportsFreeformTools = provider.SupportsFreeformTools ?? hostedCapabilityDefault;
            var accountId = string.IsNullOrWhiteSpace(provider.RemoteAuthentication?.AccountId)
                ? null
                : provider.RemoteAuthentication.AccountId.Trim();

            // API key is irrelevant in OAuth mode; the OpenAIClientProvider injects a placeholder so
            // the SDK still constructs a client.
            var apiKey = config.ModelService is not null || authMethod == ModelProviderAuthMethods.ChatGptOAuth
                ? string.Empty
                : provider.ApiKey?.Trim() ?? string.Empty;

            runtime = new EffectiveModelRuntime(
                providerId,
                string.Empty,
                protocol,
                string.IsNullOrWhiteSpace(provider.DisplayName) ? providerId : provider.DisplayName.Trim(),
                apiKey,
                endPoint,
                timeout,
                maxOutputTokens,
                ModelProviderCapabilities.ForProtocol(protocol),
                streamMaxRetries,
                streamIdleTimeoutMs,
                configuredAuthMethod,
                accountId,
                supportsImageGeneration,
                supportsFreeformTools,
                ProviderStateDirectory: string.IsNullOrWhiteSpace(config.GlobalConfigPath)
                    ? null
                    : Path.GetDirectoryName(config.GlobalConfigPath),
                IsRemote: config.ModelService is not null,
                CallerNamespace: config.ModelService?.CallerId,
                WebSearchBackend: ResolveWebSearchBackend(provider));
            return true;
        }

        runtime = null!;
        return false;
    }

    private static string NormalizeEndpoint(string protocol, string? endpoint, string authMethod)
    {
        if (authMethod == ModelProviderAuthMethods.ChatGptOAuth)
            return ModelProviderDefaults.ChatGptBackendEndpoint;

        if (!string.IsNullOrWhiteSpace(endpoint))
            return endpoint.Trim();

        return protocol switch
        {
            ModelProviderProtocols.OpenAIChatCompletions => ModelProviderDefaults.DefaultOpenAIEndpoint,
            ModelProviderProtocols.OpenAIResponses => ModelProviderDefaults.DefaultOpenAIEndpoint,
            ModelProviderProtocols.AnthropicMessages => ModelProviderDefaults.DefaultAnthropicEndpoint,
            ModelProviderProtocols.GoogleInteractions => ModelProviderDefaults.DefaultGoogleEndpoint,
            _ => string.Empty
        };
    }

    private static int? NormalizePositiveNullable(int? value) =>
        value is > 0 ? value : null;

    private static int NormalizeStreamMaxRetries(int? value) =>
        value.HasValue
            ? Math.Clamp(value.Value, 0, ModelProviderDefaults.MaxStreamMaxRetries)
            : ModelProviderDefaults.DefaultStreamMaxRetries;

    private static int NormalizeStreamIdleTimeoutMs(int? value) =>
        value is > 0 ? value.Value : ModelProviderDefaults.DefaultStreamIdleTimeoutMs;
}

public sealed class ModelProviderConfigurationException(
    ModelCatalogErrorCode errorCode,
    string message)
    : InvalidOperationException(message)
{
    public ModelCatalogErrorCode ErrorCode { get; } = errorCode;
}
