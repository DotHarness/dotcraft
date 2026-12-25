using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public static class ProviderContractMapper
{
    public static async Task<IReadOnlyList<Contract.ProviderInfo>> BuildProviderInfosAsync(
        AppConfig config, IModelRuntimeResolver? resolver, ProviderAuthenticationCoordinator? authentication, CancellationToken ct)
    {
        var infos = new List<Contract.ProviderInfo>();
        config.RuntimeResolver = resolver;
        foreach (var (id, provider) in config.Providers.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase))
        {
            var authenticated = authentication is null
                ? provider.RemoteAuthentication?.IsAuthenticated
                : await authentication.TryGetAuthenticatedAsync(config, id, ct).ConfigureAwait(false);
            infos.Add(BuildProviderInfo(id, provider, ResolveRuntime(config, id, resolver), authenticated,
                ResolvePluginId(provider, resolver), managedByModelService: config.ModelService is not null));
        }
        return infos;
    }

    public static IReadOnlyList<Contract.ProviderInfo> BuildProviderInfos(AppConfig config, IModelRuntimeResolver? resolver = null)
    {
        return config.Providers
            .OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
            .Select(pair => BuildProviderInfo(pair.Key, pair.Value, ResolveRuntime(config, pair.Key, resolver),
                pluginId: ResolvePluginId(pair.Value, resolver), managedByModelService: config.ModelService is not null))
            .ToList();
    }

    public static Contract.ProviderInfo BuildProviderInfo(
        string id,
        AppConfig.ModelProviderConfig provider,
        EffectiveModelRuntime? runtime = null,
        bool? authenticated = null,
        string? pluginId = null,
        bool managedByModelService = false)
    {
        var custom = !string.IsNullOrWhiteSpace(provider.BackendId);
        var normalizedProtocol = string.Empty;
        var protocolValid = custom || ModelProviderProtocols.TryNormalize(provider.Protocol, out normalizedProtocol);
        var protocol = custom
            ? runtime?.Protocol ?? provider.Protocol
            : protocolValid
                ? normalizedProtocol
                : provider.Protocol?.Trim() ?? string.Empty;
        var authMethod = custom ? runtime?.AuthMethod ?? provider.AuthMethod : ModelProviderAuthMethods.Normalize(provider.AuthMethod);
        var builtInValid = !custom && protocolValid
            && (!ModelProviderAuthMethods.IsChatGptOAuth(authMethod) || ModelProviderProtocols.IsOpenAIProtocol(protocol));
        var emptyCapabilities = new ModelProviderCapabilities
        {
            StreamingChat = false,
            ToolCalling = false,
            ModelListing = false,
            TokenUsageReporting = false
        };
        return new Contract.ProviderInfo
        {
            Id = id,
            BackendId = custom ? provider.BackendId! : default(Protocol.Optional<string>),
            PluginId = pluginId is null ? default(Protocol.Optional<string>) : pluginId,
            BackendSettings = custom ? System.Text.Json.JsonSerializer.SerializeToElement(provider.BackendSettings) : default(Protocol.Optional<System.Text.Json.JsonElement>),
            ManagedBy = managedByModelService ? "modelService" : default,
            IsAuthenticated = (authenticated ?? provider.RemoteAuthentication?.IsAuthenticated) is { } ready
                ? ready : default(Protocol.Optional<bool>),
            DisplayName = string.IsNullOrWhiteSpace(provider.DisplayName) ? id : provider.DisplayName.Trim(),
            Protocol = protocol,
            ApiKey = string.IsNullOrWhiteSpace(provider.ApiKey) ? null : "********",
            HasApiKey = !string.IsNullOrWhiteSpace(provider.ApiKey),
            WebSearchBackend = ModelProviderResolver.ResolveWebSearchBackend(provider) is { } backend ? backend : default(Protocol.Optional<string>),
            EndPoint = provider.EndPoint?.Trim() ?? string.Empty,
            NetworkTimeoutSeconds = provider.NetworkTimeoutSeconds,
            MaxOutputTokens = provider.MaxOutputTokens,
            StreamMaxRetries = provider.StreamMaxRetries,
            StreamIdleTimeoutMs = provider.StreamIdleTimeoutMs,
            SupportsImageGeneration = custom
                ? runtime is { IsRemote: false, Capabilities.ImageGeneration: true }
                : builtInValid && ModelProviderResolver.ResolveImageGenerationSupport(provider),
            SupportsTranscription = builtInValid && !managedByModelService
                && ModelProviderResolver.ResolveTranscriptionSupport(provider),
            AuthMethod = authMethod,
            Capabilities = MapProviderCapabilities(custom
                ? runtime?.Capabilities ?? emptyCapabilities
                : builtInValid
                    ? ModelProviderCapabilities.ForProtocol(protocol)
                    : emptyCapabilities)
        };
    }

    private static string? ResolvePluginId(AppConfig.ModelProviderConfig provider, IModelRuntimeResolver? resolver) =>
        resolver is ModelBackendResolver backends && !string.IsNullOrWhiteSpace(provider.BackendId)
            ? backends.TryGetPluginId(provider.BackendId.Trim())
            : null;

    private static EffectiveModelRuntime? ResolveRuntime(AppConfig config, string id, IModelRuntimeResolver? resolver)
    {
        if (resolver is null || string.IsNullOrWhiteSpace(config.Providers[id].BackendId)) return null;
        try { return resolver.Normalize(ModelProviderResolver.ResolveProvider(config, id)); }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException) { return null; }
    }

    internal static Contract.ModelReasoningCapability? MapReasoningCapability(
        ModelThinkingAdapterCatalog.ReasoningCapabilityData? capability,
        bool includeUltra)
    {
        if (capability == null)
            return null;

        var ordered = capability.SupportedEfforts
            .OrderBy(static option => option.Effort == ProviderReasoningEffort.Persistent)
            .ToList();
        var efforts = ordered.Select(option => new Contract.ModelReasoningEffortOption
            {
                Effort = ReasoningEffortToken(option.Effort),
                Label = string.IsNullOrWhiteSpace(option.Label) ? DefaultReasoningEffortLabel(option.Effort) : option.Label!,
                Description = string.IsNullOrWhiteSpace(option.Description)
                    ? DefaultReasoningEffortDescription(option.Effort)
                    : option.Description!
            }).ToList();
        if (includeUltra && capability.SupportedEfforts.Any(static option => option.Effort == ProviderReasoningEffort.Max))
        {
            var persistentIndex = ordered.FindIndex(static option => option.Effort == ProviderReasoningEffort.Persistent);
            efforts.Insert(persistentIndex < 0 ? efforts.Count : persistentIndex, new Contract.ModelReasoningEffortOption
            {
                Effort = "ultra",
                Label = "Ultra",
                Description = "Proactively plans and coordinates dynamic workflows for substantive tasks."
            });
        }

        return new Contract.ModelReasoningCapability
        {
            SupportsDisable = capability.SupportsDisable,
            DefaultEnabled = capability.DefaultEnabled ? true : default(Protocol.Optional<bool>),
            SupportedEfforts = new Protocol.Optional<IReadOnlyList<Contract.ModelReasoningEffortOption>>(
                efforts),
            DefaultEffort = ReasoningEffortToken(capability.DefaultEffort),
            SupportedOutputs = new Protocol.Optional<IReadOnlyList<string>>(
                capability.SupportedOutputs.Select(ReasoningOutputToken).ToArray()),
            DefaultOutput = ReasoningOutputToken(capability.DefaultOutput)
        };
    }

    private static Contract.ModelSpeedCapability? MapSpeedCapability(
        AppConfig config,
        string? protocol,
        ModelCatalogEntry model)
    {
        var modes = model.SpeedModes
            ?? (ModelCatalog.SupportsFast(config, protocol, model.Id) ? ["standard", "fast"] : null);
        return modes?.Any(mode => mode != "standard") == true
            ? new Contract.ModelSpeedCapability
            {
                SupportedModes = new Protocol.Optional<IReadOnlyList<string>>(modes),
                DefaultMode = "standard"
            }
            : null;
    }

    public static Contract.ModelCatalogItem[] BuildModelCatalogItems(
        AppConfig config,
        string? providerId,
        string? protocol,
        string? endpoint,
        IReadOnlyList<ModelCatalogEntry> models,
        bool includeUltra)
    {
        var preferred = ModelPreferenceRules.Find(config.ProviderPreferences, providerId)?.Model.Trim();
        var defaultId = models.Any(model => string.Equals(model.Id, preferred, StringComparison.Ordinal))
            ? preferred
            : models.FirstOrDefault()?.Id;
        var backend = ModelProviderResolver.IsBackendProvider(config, providerId);
        return [.. models.Select(model => new Contract.ModelCatalogItem
        {
            Id = model.Id,
            DisplayName = OmitIfBlank(model.DisplayName),
            IsDefault = model.Id == defaultId,
            OwnedBy = model.OwnedBy,
            CreatedAt = model.CreatedAt,
            Reasoning = MapReasoningCapability(
                ModelThinkingAdapterResolver.ResolveReasoningCapability(config, providerId, protocol, endpoint, model),
                includeUltra),
            Speed = backend ? null : MapSpeedCapability(config, protocol, model),
            ContextWindow = model.ContextWindow ?? ModelCatalog.Resolve(config, model.Id),
            MaxOutputTokens = model.MaxOutputTokens is { } max ? max : default(Protocol.Optional<int>),
            SupportedProtocols = model.SupportedProtocols is { } protocols ? new(protocols) : default,
            DefaultProtocol = model.DefaultProtocol is { } selected ? selected : default(Protocol.Optional<string>),
            InputModalities = model.InputModalities is { } inputs ? new(inputs) : default,
            Pricing = model.Pricing is { } price ? new Contract.ModelPricingInfo
            { InputPerMillion = price.InputPerMillion, OutputPerMillion = price.OutputPerMillion,
                CacheReadPerMillion = price.CacheReadPerMillion, CacheWritePerMillion = price.CacheWritePerMillion } : default(Protocol.Optional<Contract.ModelPricingInfo>)
        })];
    }

    private static Protocol.Optional<string> OmitIfBlank(string? value) =>
        string.IsNullOrWhiteSpace(value) ? default(Protocol.Optional<string>) : value.Trim();

    public static string? FormatModelListErrorMessage(string? message, string? endpoint)
    {
        if (string.IsNullOrWhiteSpace(endpoint))
            return message;

        var baseMessage = string.IsNullOrWhiteSpace(message)
            ? "Model list request failed."
            : message.Trim();
        return $"{baseMessage} Endpoint: {endpoint.Trim()}";
    }

    private static Contract.ProviderCapabilities MapProviderCapabilities(ModelProviderCapabilities capabilities) => new()
    {
        StreamingChat = capabilities.StreamingChat,
        ToolCalling = capabilities.ToolCalling,
        ModelListing = capabilities.ModelListing,
        TokenUsageReporting = capabilities.TokenUsageReporting,
        CachedInputUsageReporting = capabilities.CachedInputUsageReporting,
        PromptCacheRequestShaping = capabilities.PromptCacheRequestShaping,
        ExtendedThinking = capabilities.ExtendedThinking,
        ToolChoiceControls = capabilities.ToolChoiceControls,
        RawMetadataPassthrough = capabilities.RawMetadataPassthrough,
        ResponsesApi = capabilities.ResponsesApi,
        NativeDeferredToolLoading = capabilities.NativeDeferredToolLoading
    };

    private static string DefaultReasoningEffortLabel(ProviderReasoningEffort effort) => effort switch
    {
        ProviderReasoningEffort.Low => "Low",
        ProviderReasoningEffort.Medium => "Medium",
        ProviderReasoningEffort.High => "High",
        ProviderReasoningEffort.ExtraHigh => "Extra High",
        ProviderReasoningEffort.Max => "Max",
        ProviderReasoningEffort.Persistent => "Persistent",
        _ => effort.ToString()
    };

    private static string DefaultReasoningEffortDescription(ProviderReasoningEffort effort) => effort switch
    {
        ProviderReasoningEffort.Low => "Faster, lighter reasoning.",
        ProviderReasoningEffort.Medium => "Balanced reasoning.",
        ProviderReasoningEffort.High => "Deeper reasoning.",
        ProviderReasoningEffort.ExtraHigh => "Extra high reasoning.",
        ProviderReasoningEffort.Max => "Maximum reasoning effort.",
        ProviderReasoningEffort.Persistent => "Keeps working on long-running tasks.",
        _ => string.Empty
    };

    private static string ReasoningEffortToken(ProviderReasoningEffort effort) => effort switch
    {
        ProviderReasoningEffort.None => "none",
        ProviderReasoningEffort.Low => "low",
        ProviderReasoningEffort.Medium => "medium",
        ProviderReasoningEffort.High => "high",
        ProviderReasoningEffort.ExtraHigh => "extraHigh",
        ProviderReasoningEffort.Max => "max",
        ProviderReasoningEffort.Persistent => "persistent",
        _ => effort.ToString()
    };

    private static string ReasoningOutputToken(ReasoningOutput output) => output switch
    {
        ReasoningOutput.None => "none",
        ReasoningOutput.Summary => "summary",
        ReasoningOutput.Full => "full",
        _ => output.ToString()
    };
}
