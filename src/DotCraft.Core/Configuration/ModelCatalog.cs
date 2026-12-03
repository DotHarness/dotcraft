using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Context.Compaction;

namespace DotCraft.Configuration;

public static class ModelCatalog
{
    public const int DefaultContextWindow = 256_000;
    public const string FileName = "models.json";

    private const int MinContextWindow = 1_000;

    public static void ApplyToConfig(
        AppConfig config,
        string? globalConfigPath,
        string? workspaceConfigPath)
    {
        config.GlobalConfigPath = globalConfigPath;
        config.WorkspaceConfigPath = workspaceConfigPath;
        config.Compaction.ContextWindow = ResolveCompactionConfig(
            config, ModelProviderResolver.ResolveConfiguredModel(config)).ContextWindow;
    }

    public static CompactionConfig ResolveCompactionConfig(
        AppConfig config,
        string? model,
        int? reportedCapacity = null,
        ProviderContextBudget? providerBudget = null,
        int? windowOverride = null)
    {
        ArgumentNullException.ThrowIfNull(config);
        var compaction = config.Compaction.Clone();
        var catalogWindow = reportedCapacity ?? ResolveInputCapacity(model,
            CatalogPathForConfig(config.GlobalConfigPath), CatalogPathForConfig(config.WorkspaceConfigPath));
        compaction.ContextWindow = compaction.MaxContextWindow > 0
            ? Math.Min(catalogWindow, compaction.MaxContextWindow)
            : catalogWindow;
        if (providerBudget is { MaxContextWindow: > 0 })
        {
            compaction.ContextWindow = Math.Min(compaction.ContextWindow, providerBudget.MaxContextWindow);
            compaction.ProviderBudget = providerBudget;
        }
        compaction.AutoContextWindow = compaction.EffectiveContextWindow();
        if (compaction.AutoCompactWindow is > 0 and var preferred && preferred < compaction.AutoContextWindow)
        {
            compaction.AutoContextWindow = preferred;
            if (windowOverride is null)
            {
                if (compaction.ProviderBudget is not null)
                    compaction.AutoCompactTriggerCeiling = compaction.AutoCompactThreshold();
                windowOverride = preferred;
            }
        }
        if (windowOverride is > 0 and var window)
        {
            // The override is the effective window, so the summary reserve sits above it.
            compaction.ContextWindow = window + compaction.SummaryReserveTokens;
            compaction.ProviderBudget = null;
        }
        return compaction;
    }

    public static int Resolve(AppConfig config, string? model) => Resolve(model,
        CatalogPathForConfig(config.GlobalConfigPath), CatalogPathForConfig(config.WorkspaceConfigPath));

    public static int Resolve(string? model, string? globalCatalogPath = null, string? workspaceCatalogPath = null)
        => ResolveDetailed(model, globalCatalogPath, workspaceCatalogPath).ContextWindow;

    public static ModelContextWindowResolution ResolveDetailed(
        string? model,
        string? globalCatalogPath = null,
        string? workspaceCatalogPath = null)
    {
        var catalog = LoadBuiltInCatalog();
        MergeFile(catalog, globalCatalogPath);
        MergeFile(catalog, workspaceCatalogPath);

        var match = ResolveModelWindow(model, catalog.Models);
        return match == null
            ? new ModelContextWindowResolution(
                catalog.DefaultContextWindow ?? DefaultContextWindow,
                HasExplicitMatch: false,
                MatchedPattern: null,
                MatchKind: null)
            : new ModelContextWindowResolution(
                match.Value,
                HasExplicitMatch: true,
                match.Pattern,
                match.MatchKind);
    }

    internal static int ResolveInputCapacity(
        string? model,
        string? globalCatalogPath = null,
        string? workspaceCatalogPath = null)
    {
        var catalog = LoadBuiltInCatalog();
        MergeFile(catalog, globalCatalogPath);
        MergeFile(catalog, workspaceCatalogPath);

        var window = ResolveModelWindow(model, catalog.Models)?.Value
                     ?? catalog.DefaultContextWindow ?? DefaultContextWindow;
        var maxInput = ResolveModelCapability(model, catalog.Models, static entry => entry.MaxInputTokens is not null)
            ?.Value.MaxInputTokens;
        return maxInput is { } limit ? Math.Min(window, limit) : window;
    }

    /// <summary>Resolves the merged catalog's USD-per-million price for a model, or null when the model has none.</summary>
    public static ModelPricing? ResolvePricing(AppConfig config, string? model)
    {
        ArgumentNullException.ThrowIfNull(config);
        return ResolvePricing(model, CatalogPathForConfig(config.GlobalConfigPath), CatalogPathForConfig(config.WorkspaceConfigPath));
    }

    internal static ModelPricing? ResolvePricing(
        string? model,
        string? globalCatalogPath = null,
        string? workspaceCatalogPath = null)
    {
        var catalog = LoadBuiltInCatalog();
        MergeFile(catalog, globalCatalogPath);
        MergeFile(catalog, workspaceCatalogPath);
        return ResolveModelCapability(model, catalog.Models, static entry => entry.Pricing is not null)?.Value.Pricing;
    }

    public static bool SupportsFast(AppConfig config, string? protocol, string? model)
    {
        ArgumentNullException.ThrowIfNull(config);

        return SupportsFast(
            protocol,
            model,
            CatalogPathForConfig(config.GlobalConfigPath),
            CatalogPathForConfig(config.WorkspaceConfigPath));
    }

    internal static bool SupportsFast(
        string? protocol,
        string? model,
        string? globalCatalogPath = null,
        string? workspaceCatalogPath = null)
    {
        var catalog = LoadBuiltInCatalog();
        MergeFile(catalog, globalCatalogPath);
        MergeFile(catalog, workspaceCatalogPath);

        var match = ResolveModelCapability(model, catalog.Models, static entry => entry.HasFastDeclaration);
        return match?.Value.Fast?.Matches(protocol) == true;
    }

    internal static CatalogData LoadJson(string json)
    {
        var catalog = new CatalogData();
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            return catalog;

        if (TryGetProperty(root, "defaultContextWindow", out var defaultElement)
            && TryReadContextWindow(defaultElement, out var defaultContextWindow))
        {
            catalog.DefaultContextWindow = defaultContextWindow;
        }

        if (TryGetProperty(root, "models", out var modelsElement)
            && modelsElement.ValueKind == JsonValueKind.Object)
        {
            foreach (var model in modelsElement.EnumerateObject())
            {
                if (string.IsNullOrWhiteSpace(model.Name))
                    continue;

                if (model.Value.ValueKind != JsonValueKind.Object)
                    continue;

                var entry = new ModelData();
                if (TryGetProperty(model.Value, "contextWindow", out var contextWindowElement)
                    && TryReadContextWindow(contextWindowElement, out var contextWindow))
                {
                    entry.ContextWindow = contextWindow;
                }

                if (TryGetProperty(model.Value, "maxInputTokens", out var maxInputElement)
                    && TryReadContextWindow(maxInputElement, out var maxInputTokens))
                {
                    entry.MaxInputTokens = maxInputTokens;
                }

                if (TryGetProperty(model.Value, "fast", out var fastElement))
                {
                    if (fastElement.ValueKind == JsonValueKind.Null)
                    {
                        entry.HasFastDeclaration = true;
                    }
                    else if (TryReadFastCapability(fastElement, out var fast))
                    {
                        entry.HasFastDeclaration = true;
                        entry.Fast = fast;
                    }
                }

                if (TryGetProperty(model.Value, "pricing", out var pricingElement)
                    && TryReadPricing(pricingElement, out var pricing))
                {
                    entry.Pricing = pricing;
                }

                if (entry.ContextWindow is not null || entry.MaxInputTokens is not null || entry.HasFastDeclaration
                    || entry.Pricing is not null)
                    catalog.Models[model.Name.Trim()] = entry;
            }
        }

        return catalog;
    }

    private static CatalogData LoadBuiltInCatalog()
    {
        var source = BuiltInModelCatalog.Instance;
        var catalog = new CatalogData { DefaultContextWindow = source.DefaultContextWindow };
        foreach (var (id, model) in source.Models)
        {
            var fast = model.Fast is null ? null : new FastCapabilityData();
            if (fast is not null) fast.Protocols.UnionWith(model.Fast!.Protocols);
            catalog.Models[id] = new ModelData
            {
                ContextWindow = model.ContextWindow, MaxInputTokens = model.MaxInputTokens,
                HasFastDeclaration = model.HasFastDeclaration, Fast = fast, Pricing = model.Pricing
            };
        }
        return catalog;
    }

    private static void MergeFile(CatalogData target, string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
            return;

        try
        {
            var overrideCatalog = LoadJson(File.ReadAllText(path));
            target.MergeFrom(overrideCatalog);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
        catch (JsonException)
        {
        }
    }

    private static CatalogMatch<int>? ResolveModelWindow(
        string? model,
        IReadOnlyDictionary<string, ModelData> models)
    {
        var match = ResolveModelCapability(model, models, static entry => entry.ContextWindow is not null);
        return match is null
            ? null
            : new CatalogMatch<int>(match.Pattern, match.Value.ContextWindow!.Value, match.MatchKind);
    }

    private static CatalogMatch<ModelData>? ResolveModelCapability(
        string? model,
        IReadOnlyDictionary<string, ModelData> models,
        Func<ModelData, bool> predicate)
    {
        var normalizedModel = ModelCapabilityIdentity.ForMatching(model);
        if (string.IsNullOrWhiteSpace(normalizedModel))
            return null;

        var prefixMatch = ResolveByLongestPrefix(normalizedModel, models, predicate);
        var suffixMatch = ResolveNamespacedSuffixes(normalizedModel, models, predicate);
        if (prefixMatch is null)
            return suffixMatch;
        if (suffixMatch is null || prefixMatch.Pattern.Length >= suffixMatch.Pattern.Length)
            return prefixMatch;
        return suffixMatch;
    }

    private static CatalogMatch<ModelData>? ResolveNamespacedSuffixes(
        string model,
        IReadOnlyDictionary<string, ModelData> models,
        Func<ModelData, bool> predicate)
    {
        var bestLength = -1;
        CatalogMatch<ModelData>? bestMatch = null;
        for (var i = 0; i < model.Length; i++)
        {
            if (model[i] != '/' || i == model.Length - 1)
                continue;

            var suffix = model[(i + 1)..];
            foreach (var (pattern, entry) in models)
            {
                if (!predicate(entry))
                    continue;
                if (!ModelCapabilityIdentity.MatchesPrefix(suffix, pattern))
                    continue;

                if (pattern.Length <= bestLength)
                    continue;

                bestLength = pattern.Length;
                bestMatch = new CatalogMatch<ModelData>(pattern, entry, "namespacedSuffix");
            }
        }

        return bestMatch;
    }

    private static CatalogMatch<ModelData>? ResolveByLongestPrefix(
        string model,
        IReadOnlyDictionary<string, ModelData> models,
        Func<ModelData, bool> predicate)
    {
        var bestLength = -1;
        CatalogMatch<ModelData>? bestMatch = null;
        foreach (var (pattern, entry) in models)
        {
            if (!predicate(entry))
                continue;
            if (!ModelCapabilityIdentity.MatchesPrefix(model, pattern))
                continue;

            if (pattern.Length <= bestLength)
                continue;

            bestLength = pattern.Length;
            bestMatch = new CatalogMatch<ModelData>(pattern, entry, "prefix");
        }

        return bestMatch;
    }

    private static string? CatalogPathForConfig(string? configPath)
    {
        if (string.IsNullOrWhiteSpace(configPath))
            return null;

        var directory = Path.GetDirectoryName(configPath);
        return string.IsNullOrWhiteSpace(directory)
            ? null
            : Path.Combine(directory, FileName);
    }

    private static bool TryReadContextWindow(JsonElement element, out int value)
    {
        value = 0;
        if (element.ValueKind != JsonValueKind.Number || !element.TryGetInt32(out var parsed))
            return false;

        if (parsed < MinContextWindow)
            return false;

        value = parsed;
        return true;
    }

    private static bool TryReadPricing(JsonElement element, out ModelPricing? pricing)
    {
        pricing = null;
        if (element.ValueKind != JsonValueKind.Object)
            return false;

        var input = ReadPrice(element, "inputPerMillion");
        var output = ReadPrice(element, "outputPerMillion");
        if (input is null && output is null)
            return false;

        pricing = new ModelPricing(input, output, ReadPrice(element, "cacheReadPerMillion"), ReadPrice(element, "cacheWritePerMillion"));
        return true;
    }

    private static decimal? ReadPrice(JsonElement root, string propertyName) =>
        TryGetProperty(root, propertyName, out var element)
        && element.ValueKind == JsonValueKind.Number
        && element.TryGetDecimal(out var value)
        && value >= 0
            ? value
            : null;

    private static bool TryReadFastCapability(JsonElement element, out FastCapabilityData capability)
    {
        capability = new FastCapabilityData();
        if (element.ValueKind != JsonValueKind.Object)
            return false;

        ReadStringArray(element, "protocols", capability.Protocols);
        return capability.Protocols.Count > 0;
    }

    private static void ReadStringArray(JsonElement root, string propertyName, ISet<string> target)
    {
        if (!TryGetProperty(root, propertyName, out var element) || element.ValueKind != JsonValueKind.Array)
            return;

        foreach (var item in element.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(item.GetString()))
                target.Add(item.GetString()!.Trim());
        }
    }

    private static bool TryGetProperty(JsonElement element, string name, out JsonElement value)
    {
        foreach (var property in element.EnumerateObject())
        {
            if (string.Equals(property.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                value = property.Value;
                return true;
            }
        }

        value = default;
        return false;
    }

    internal sealed class CatalogData
    {
        public int? DefaultContextWindow { get; set; }

        public Dictionary<string, ModelData> Models { get; } = new(StringComparer.OrdinalIgnoreCase);

        public void MergeFrom(CatalogData other)
        {
            if (other.DefaultContextWindow is not null)
                DefaultContextWindow = other.DefaultContextWindow;

            foreach (var (model, source) in other.Models)
            {
                if (!Models.TryGetValue(model, out var target))
                {
                    Models[model] = source.Clone();
                    continue;
                }

                if (source.ContextWindow is not null)
                    target.ContextWindow = source.ContextWindow;
                if (source.MaxInputTokens is not null)
                    target.MaxInputTokens = source.MaxInputTokens;
                if (source.HasFastDeclaration)
                {
                    target.HasFastDeclaration = true;
                    target.Fast = source.Fast?.Clone();
                }
                if (source.Pricing is not null)
                    target.Pricing = source.Pricing;
            }
        }
    }

    internal sealed class ModelData
    {
        public int? ContextWindow { get; set; }

        public int? MaxInputTokens { get; set; }

        public bool HasFastDeclaration { get; set; }

        public FastCapabilityData? Fast { get; set; }

        public ModelPricing? Pricing { get; set; }

        public ModelData Clone() => new()
        {
            ContextWindow = ContextWindow,
            MaxInputTokens = MaxInputTokens,
            HasFastDeclaration = HasFastDeclaration,
            Fast = Fast?.Clone(),
            Pricing = Pricing
        };
    }

    internal sealed class FastCapabilityData
    {
        public HashSet<string> Protocols { get; } = new(StringComparer.OrdinalIgnoreCase);

        public bool Matches(string? protocol) =>
            ModelProviderProtocols.TryNormalize(protocol, out var normalizedProtocol)
            && Protocols.Contains(normalizedProtocol);

        public FastCapabilityData Clone()
        {
            var clone = new FastCapabilityData();
            foreach (var protocol in Protocols)
                clone.Protocols.Add(protocol);
            return clone;
        }
    }

    private sealed record CatalogMatch<T>(string Pattern, T Value, string MatchKind);
}

public sealed record ModelContextWindowResolution(
    int ContextWindow,
    bool HasExplicitMatch,
    string? MatchedPattern,
    string? MatchKind);
