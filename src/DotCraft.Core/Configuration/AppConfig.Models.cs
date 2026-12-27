using System.Text.Json.Serialization;
using DotCraft.Agents;

namespace DotCraft.Configuration;

public sealed partial class AppConfig
{
    [JsonIgnore, ConfigField(Ignore = true)]
    public IModelRuntimeResolver? RuntimeResolver { get; set; }

    [ConfigField(FieldType = "json", UserLayerOnly = true, Reload = ReloadBehavior.SubsystemRestart, HasReload = true, SubsystemKey = ConfigurationSubsystems.ModelService)]
    public ModelServiceConfig? ModelService { get; set; }

    private readonly Lock _providerGate = new();
    private Dictionary<string, ModelProviderConfig> _replacedProviders = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>A local provider with the same id is set aside until the service stops supplying that id.</summary>
    public void SetRemoteProviders(IReadOnlyDictionary<string, ModelProviderConfig> remote)
    {
        ArgumentNullException.ThrowIfNull(remote);
        lock (_providerGate)
            MergeProviders(Providers.Where(pair => !pair.Value.IsRemote).Concat(_replacedProviders).ToArray(), [.. remote]);
    }

    public void SetLocalProviders(IReadOnlyDictionary<string, ModelProviderConfig> local)
    {
        ArgumentNullException.ThrowIfNull(local);
        lock (_providerGate)
            MergeProviders([.. local], Providers.Where(pair => pair.Value is { IsRemote: true }).ToArray());
    }

    private void MergeProviders(
        KeyValuePair<string, ModelProviderConfig>[] local,
        KeyValuePair<string, ModelProviderConfig>[] remote)
    {
        var merged = new Dictionary<string, ModelProviderConfig>(remote, StringComparer.OrdinalIgnoreCase);
        var replaced = new Dictionary<string, ModelProviderConfig>(StringComparer.OrdinalIgnoreCase);
        foreach (var (id, provider) in local)
        {
            if (!merged.TryAdd(id, provider))
                replaced[id] = provider;
        }
        _replacedProviders = replaced;
        Providers = merged;
    }

    public sealed class ModelServiceConfig
    {
        public string? Id { get; set; }
        public string? DisplayName { get; set; }
        public string Endpoint { get; set; } = string.Empty;
        [ConfigField(Sensitive = true)]
        public string Token { get; set; } = string.Empty;
        /// <summary>Stored configuration never replaces a connection the embedding host supplied.</summary>
        [JsonIgnore]
        public bool IsHostSupplied { get; set; }
    }

    public sealed class ModelProviderConfig
    {
        private string? _protocol;
        private string? _authMethod;
        public string? BackendId { get; set; }
        public System.Text.Json.Nodes.JsonObject BackendSettings { get; set; } = new();

        [JsonIgnore]
        public bool IsRemote { get; set; }

        [JsonIgnore]
        public string? RemoteCallerId { get; set; }

        [JsonIgnore]
        public ProviderAuthenticationStatus? RemoteAuthentication { get; set; }

        [JsonIgnore]
        public string? RemoteWebSearchBackend { get; set; }

        [JsonIgnore]
        public IReadOnlyDictionary<string, ProviderRequestAdaptation>? RemoteModels { get; set; }
        [JsonIgnore] public ModelCatalogResult? RemoteCatalogState { get; set; }
        [JsonIgnore] public ProviderUsageSnapshot? RemoteUsage { get; set; }

        public string DisplayName { get; set; } = string.Empty;

        public string Protocol
        {
            get => _protocol ?? (string.IsNullOrWhiteSpace(BackendId) ? ModelProviderProtocols.OpenAIChatCompletions : string.Empty);
            set => _protocol = value;
        }

        [ConfigField(Sensitive = true)]
        public string ApiKey { get; set; } = string.Empty;

        [ConfigField(Hint = "Authentication method: 'apiKey' or 'chatgptOAuth' (OpenAI subscription).")]
        public string AuthMethod
        {
            get => _authMethod ?? (string.IsNullOrWhiteSpace(BackendId) ? ModelProviderAuthMethods.ApiKey : string.Empty);
            set => _authMethod = value;
        }

        /// <summary>Empty values use the protocol's official default endpoint.</summary>
        public string EndPoint { get; set; } = string.Empty;

        public int? NetworkTimeoutSeconds { get; set; }

        [ConfigField(Min = 1, Hint = "Default max output tokens for provider requests when the request does not override it.")]
        public int? MaxOutputTokens { get; set; }

        [ConfigField(Min = 0, Hint = "Maximum stream reconnection attempts. 0 disables stream retry.")]
        public int? StreamMaxRetries { get; set; }

        [ConfigField(Min = 1, Hint = "Streaming idle timeout in milliseconds.")]
        public int? StreamIdleTimeoutMs { get; set; }

        public bool? SupportsImageGeneration { get; set; }

        public bool? SupportsFreeformTools { get; set; }

        public ModelProviderConfig Clone() => new()
        {
            BackendId = BackendId,
            BackendSettings = (System.Text.Json.Nodes.JsonObject)BackendSettings.DeepClone(),
            IsRemote = IsRemote,
            RemoteCallerId = RemoteCallerId,
            RemoteAuthentication = RemoteAuthentication,
            RemoteWebSearchBackend = RemoteWebSearchBackend,
            RemoteModels = RemoteModels,
            RemoteCatalogState = RemoteCatalogState, RemoteUsage = RemoteUsage,
            DisplayName = DisplayName,
            Protocol = Protocol,
            ApiKey = ApiKey,
            AuthMethod = AuthMethod,
            EndPoint = EndPoint,
            NetworkTimeoutSeconds = NetworkTimeoutSeconds,
            MaxOutputTokens = MaxOutputTokens,
            StreamMaxRetries = StreamMaxRetries,
            StreamIdleTimeoutMs = StreamIdleTimeoutMs,
            SupportsImageGeneration = SupportsImageGeneration,
            SupportsFreeformTools = SupportsFreeformTools
        };
    }

}
