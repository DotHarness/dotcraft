namespace DotCraft.Configuration;

/// <summary>Stable protocol identifiers understood by the DotCraft model runtime.</summary>
public static class ModelProviderProtocols
{
    public const string OpenAIChatCompletions = "openai-chat-completions";
    public const string OpenAIResponses = "openai-responses";
    public const string OpenAI = OpenAIChatCompletions;
    public const string AnthropicMessages = "anthropic-messages";
    public const string GoogleInteractions = "google-interactions";

    public static string Normalize(string? protocol) =>
        TryNormalize(protocol, out var normalized)
            ? normalized
            : throw new ArgumentException($"Unsupported model provider protocol '{protocol}'.", nameof(protocol));

    public static bool TryNormalize(string? protocol, out string normalized)
    {
        normalized = protocol?.Trim().ToLowerInvariant() switch
        {
            "" or null => OpenAIChatCompletions,
            OpenAIChatCompletions => OpenAIChatCompletions,
            OpenAIResponses => OpenAIResponses,
            AnthropicMessages => AnthropicMessages,
            GoogleInteractions => GoogleInteractions,
            _ => string.Empty
        };
        return normalized.Length > 0;
    }

    public static bool IsOpenAIProtocol(string? protocol) =>
        TryNormalize(protocol, out var normalized) && normalized is OpenAIChatCompletions or OpenAIResponses;

    public static bool IsOpenAIResponses(string? protocol) =>
        string.Equals(Normalize(protocol), OpenAIResponses, StringComparison.OrdinalIgnoreCase);

    public static bool IsGoogleInteractions(string? protocol) =>
        TryNormalize(protocol, out var normalized) && normalized == GoogleInteractions;
}

/// <summary>Default values shared by runtime resolution and built-in providers.</summary>
public static class ModelProviderDefaults
{
    public const int DefaultAnthropicMaxOutputTokens = 64_000;
    public const int DefaultGoogleMaxOutputTokens = 65_536;
    public const string DefaultOpenAIEndpoint = "https://api.openai.com/v1";
    public const string DefaultAnthropicEndpoint = "https://api.anthropic.com";
    public const string DefaultGoogleEndpoint = "https://generativelanguage.googleapis.com/v1";
    public const string ChatGptBackendEndpoint = "https://chatgpt.com/backend-api/codex";
    public const string DefaultChatGptCodexModel = "gpt-6-astra";
    public const int DefaultStreamMaxRetries = 5;
    public const int MaxStreamMaxRetries = 100;
    public const int DefaultStreamIdleTimeoutMs = 300_000;

    public static bool IsOfficialGoogleEndpoint(string? endpoint) =>
        string.IsNullOrWhiteSpace(endpoint)
        || Uri.TryCreate(endpoint.Trim(), UriKind.Absolute, out var candidate)
        && new Uri(DefaultGoogleEndpoint) is var official
        && Uri.Compare(candidate, official, UriComponents.SchemeAndServer, UriFormat.SafeUnescaped, StringComparison.OrdinalIgnoreCase) == 0;

    public static bool IsOfficialOpenAIEndpoint(string endpoint)
    {
        if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var candidate) ||
            !Uri.TryCreate(DefaultOpenAIEndpoint, UriKind.Absolute, out var official))
        {
            return false;
        }

        return string.Equals(candidate.Scheme, official.Scheme, StringComparison.OrdinalIgnoreCase) &&
               string.Equals(candidate.Host, official.Host, StringComparison.OrdinalIgnoreCase) &&
               candidate.Port == official.Port &&
               string.Equals(
                   candidate.AbsolutePath.TrimEnd('/'),
                   official.AbsolutePath.TrimEnd('/'),
                   StringComparison.OrdinalIgnoreCase);
    }
}

/// <summary>Stable authentication method identifiers used by model runtimes.</summary>
public static class ModelProviderAuthMethods
{
    public const string ApiKey = "apiKey";
    public const string ChatGptOAuth = "chatgptOAuth";

    public static string Normalize(string? method)
    {
        var trimmed = method?.Trim();
        if (string.IsNullOrEmpty(trimmed))
            return ApiKey;
        return trimmed.Equals(ChatGptOAuth, StringComparison.OrdinalIgnoreCase)
            ? ChatGptOAuth
            : ApiKey;
    }

    public static bool IsChatGptOAuth(string? method) =>
        Normalize(method) == ChatGptOAuth;
}

/// <summary>Provider-neutral capabilities available for a resolved runtime.</summary>
public sealed record ModelProviderCapabilities
{
    public bool StreamingChat { get; init; } = true;
    public bool ToolCalling { get; init; } = true;
    public bool ModelListing { get; init; } = true;
    public bool TokenUsageReporting { get; init; } = true;
    public bool CachedInputUsageReporting { get; init; }
    public bool PromptCacheRequestShaping { get; init; }
    public bool ExtendedThinking { get; init; }
    public bool ToolChoiceControls { get; init; }
    public bool RawMetadataPassthrough { get; init; }
    public bool ResponsesApi { get; init; }
    public bool NativeDeferredToolLoading { get; init; }
    public bool ImageGeneration { get; init; }
    public int? MaxImageGenerationReferences { get; init; }

    public static ModelProviderCapabilities ForProtocol(string protocol)
    {
        var normalized = ModelProviderProtocols.Normalize(protocol);
        return normalized switch
        {
            ModelProviderProtocols.OpenAIChatCompletions => new ModelProviderCapabilities
            {
                CachedInputUsageReporting = true,
                PromptCacheRequestShaping = true,
                ExtendedThinking = true,
                ToolChoiceControls = true,
                RawMetadataPassthrough = true
            },
            ModelProviderProtocols.OpenAIResponses => new ModelProviderCapabilities
            {
                CachedInputUsageReporting = true,
                PromptCacheRequestShaping = true,
                ExtendedThinking = true,
                ToolChoiceControls = true,
                RawMetadataPassthrough = true,
                ResponsesApi = true,
                NativeDeferredToolLoading = true
            },
            ModelProviderProtocols.AnthropicMessages => new ModelProviderCapabilities
            {
                CachedInputUsageReporting = true,
                ExtendedThinking = true,
                PromptCacheRequestShaping = true,
                NativeDeferredToolLoading = true
            },
            ModelProviderProtocols.GoogleInteractions => new ModelProviderCapabilities
            {
                CachedInputUsageReporting = true,
                ExtendedThinking = true,
                ToolChoiceControls = true,
                RawMetadataPassthrough = true
            },
            _ => new ModelProviderCapabilities()
        };
    }
}

/// <summary>Immutable effective provider configuration supplied to an integration.</summary>
public sealed record EffectiveModelRuntime(
    string ProviderId,
    string Model,
    string Protocol,
    string DisplayName,
    string ApiKey,
    string EndPoint,
    int NetworkTimeoutSeconds,
    int? MaxOutputTokens,
    ModelProviderCapabilities Capabilities,
    int StreamMaxRetries = ModelProviderDefaults.DefaultStreamMaxRetries,
    int StreamIdleTimeoutMs = ModelProviderDefaults.DefaultStreamIdleTimeoutMs,
    string AuthMethod = ModelProviderAuthMethods.ApiKey,
    string? AccountId = null,
    bool SupportsImageGeneration = false,
    bool SupportsFreeformTools = false,
    bool UseResponsesLite = false,
    string? ProviderStateDirectory = null,
    bool IsRemote = false,
    string? CallerNamespace = null,
    DotCraft.Agents.ProviderRequestAdaptation? RequestAdaptation = null,
    string? WebSearchBackend = null)
{
    public string? BackendId { get; init; }
    public string BackendSettingsJson { get; init; } = "{}";
    public string? BackendGeneration { get; init; }
    public bool IsBuiltInBackend { get; init; }
    public string? ConfiguredProtocol { get; init; }
    public string? ConfiguredEndPoint { get; init; }
    public ModelCatalogEntry? ModelMetadata { get; init; }
    public DotCraft.Agents.ProviderContextBudget? ContextBudget { get; init; }
    public int? ConfiguredMaxOutputTokens { get; init; }
    public IReadOnlyDictionary<string, DotCraft.Agents.ProviderRequestAdaptation>? RemoteModels { get; init; }
    public ModelCatalogResult? RemoteCatalogState { get; init; }
    public DotCraft.Agents.ProviderUsageSnapshot? RemoteUsage { get; init; }

    public bool IsOpenAICompatible => (BackendId is null || IsBuiltInBackend) && ModelProviderProtocols.IsOpenAIProtocol(Protocol);
    public bool IsOpenAIResponses => (BackendId is null || IsBuiltInBackend) && ModelProviderProtocols.IsOpenAIResponses(Protocol);
    public bool IsChatGptOAuth => BackendId is null && ModelProviderAuthMethods.IsChatGptOAuth(AuthMethod);
}

/// <summary>Stable model-catalog failure classifications.</summary>
public enum ModelCatalogErrorCode
{
    None = 0,
    ProviderNotConfigured,
    MissingApiKey,
    InvalidEndpoint,
    UnsupportedProtocol,
    Unauthorized,
    Forbidden,
    EndpointNotSupported,
    Network,
    Timeout,
    Unknown
}

/// <summary>A provider-neutral model catalog entry.</summary>
public sealed class ModelCatalogEntry
{
    public string Id { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public string OwnedBy { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>Reasoning choices reported by the provider; null defers to the built-in protocol catalog.</summary>
    public ModelReasoningSupport? Reasoning { get; set; }
    public int? ContextWindow { get; set; }
    public int? MaxOutputTokens { get; set; }
    public IReadOnlyList<string>? SupportedProtocols { get; set; }
    public string? DefaultProtocol { get; set; }
    public IReadOnlyList<string>? InputModalities { get; set; }
    public ModelPricing? Pricing { get; set; }
    /// <summary>Ordered speed modes reported by the provider account, or null to use the merged model catalog.</summary>
    public IReadOnlyList<string>? SpeedModes { get; set; }
}

public sealed record ModelPricing(decimal? InputPerMillion, decimal? OutputPerMillion,
    decimal? CacheReadPerMillion = null, decimal? CacheWritePerMillion = null);

public sealed record ModelReasoningSupport(
    bool SupportsDisable,
    IReadOnlyList<ProviderReasoningEffort> SupportedEfforts,
    ProviderReasoningEffort DefaultEffort,
    bool DefaultEnabled = false,
    ProviderReasoningEffort? UpstreamDefaultEffort = null);

/// <summary>A provider-neutral model catalog operation result.</summary>
public sealed class ModelCatalogResult
{
    public bool Success { get; set; }
    public List<ModelCatalogEntry> Models { get; set; } = [];
    public ModelCatalogErrorCode ErrorCode { get; set; } = ModelCatalogErrorCode.None;
    public string? ErrorMessage { get; set; }
    public string? ProviderId { get; set; }
    public string? Protocol { get; set; }
    public string? EndPoint { get; set; }
    public string? Source { get; set; }
    public DateTimeOffset? RefreshedAt { get; set; }
    public string? RefreshNotice { get; set; }

    [System.Text.Json.Serialization.JsonIgnore]
    public string? CatalogAccountId { get; set; }
}
