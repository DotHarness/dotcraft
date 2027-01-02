using System.Text;
using DotCraft.Agents;
using DotCraft.Configuration;

namespace DotCraft.Sessions;

internal static class SubAgentModelCatalogSnapshots
{
    internal const int MaxModelOverrides = 5;

    public static async Task<SubAgentModelCatalogSnapshot> CreateAsync(
        AppConfig config,
        ModelProviderRegistry providerRegistry,
        string providerId,
        CancellationToken cancellationToken) =>
        (await CreateWithCacheStatusAsync(
            config, providerRegistry, providerId, ModelCatalogRefreshStrategy.OnlineIfUncached, cancellationToken)
            .ConfigureAwait(false)).Snapshot;

    public static async Task<(SubAgentModelCatalogSnapshot Snapshot, bool MissedCache)> CreateWithCacheStatusAsync(
        AppConfig config,
        ModelProviderRegistry providerRegistry,
        string providerId,
        ModelCatalogRefreshStrategy refreshStrategy,
        CancellationToken cancellationToken)
    {
        var (items, missedCache) = config.SubAgent.Models.Count > 0
            ? await CreateConfiguredItemsAsync(config, providerRegistry, refreshStrategy, cancellationToken).ConfigureAwait(false)
            : await CreateCatalogItemsAsync(config, providerRegistry, providerId, refreshStrategy, cancellationToken).ConfigureAwait(false);
        return (new SubAgentModelCatalogSnapshot
        {
            ProviderId = providerId,
            DefaultModel = ResolveDefaultModel(config, providerId),
            Models = items
        }, missedCache);
    }

    private static string? ResolveDefaultModel(AppConfig config, string providerId)
    {
        var preference = SubAgentModelPreference.Find(config.SubAgent.ProviderPreferences, providerId);
        if (preference == null || string.IsNullOrWhiteSpace(preference.Model))
            return null;
        var defaultProviderId = string.IsNullOrWhiteSpace(preference.ProviderId)
            ? providerId
            : preference.ProviderId.Trim();
        return $"{defaultProviderId}/{preference.Model.Trim()}";
    }

    private static async Task<(List<SubAgentModelCatalogItem> Items, bool MissedCache)> CreateCatalogItemsAsync(
        AppConfig config,
        ModelProviderRegistry providerRegistry,
        string providerId,
        ModelCatalogRefreshStrategy refreshStrategy,
        CancellationToken cancellationToken)
    {
        var result = await FetchCatalogAsync(config, providerRegistry, providerId, refreshStrategy, cancellationToken).ConfigureAwait(false);
        var missedCache = refreshStrategy == ModelCatalogRefreshStrategy.CacheOnly && !result.Success;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var items = result.Success
            ? result.Models
                .Where(model => model.Id.Trim() is { Length: > 0 } id && seen.Add(id))
                .Take(MaxModelOverrides)
                .Select(model => CreateItem(config, providerId, model.Id.Trim(), result, model))
                .ToList()
            : [];
        return (items, missedCache);
    }

    private static async Task<(List<SubAgentModelCatalogItem> Items, bool MissedCache)> CreateConfiguredItemsAsync(
        AppConfig config,
        ModelProviderRegistry providerRegistry,
        ModelCatalogRefreshStrategy refreshStrategy,
        CancellationToken cancellationToken)
    {
        var catalogs = new Dictionary<string, ModelCatalogResult>(StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var items = new List<SubAgentModelCatalogItem>();
        var missedCache = false;
        foreach (var choice in config.SubAgent.Models.Take(SubAgentModelChoiceRules.MaxChoices))
        {
            var providerId = choice.ProviderId?.Trim() ?? string.Empty;
            var model = choice.Model?.Trim() ?? string.Empty;
            if (model.Length == 0
                || !ModelProviderResolver.IsProviderUsable(config, providerId)
                || !seen.Add($"{providerId}/{model}"))
            {
                continue;
            }
            if (!catalogs.TryGetValue(providerId, out var result))
            {
                result = await FetchCatalogAsync(config, providerRegistry, providerId, refreshStrategy, cancellationToken).ConfigureAwait(false);
                catalogs[providerId] = result;
                if (refreshStrategy == ModelCatalogRefreshStrategy.CacheOnly && !result.Success)
                    missedCache = true;
            }
            var entry = result.Success
                ? result.Models.FirstOrDefault(candidate => string.Equals(candidate.Id.Trim(), model, StringComparison.OrdinalIgnoreCase))
                : null;
            items.Add(CreateItem(config, providerId, model, result, entry));
        }
        return (items, missedCache);
    }

    private static async Task<ModelCatalogResult> FetchCatalogAsync(
        AppConfig config,
        ModelProviderRegistry providerRegistry,
        string providerId,
        ModelCatalogRefreshStrategy refreshStrategy,
        CancellationToken cancellationToken)
    {
        try
        {
            return await ModelProviderCatalog.FetchAsync(
                config,
                providerRegistry,
                providerId,
                refreshStrategy,
                cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return new ModelCatalogResult { Success = false };
        }
    }

    public static SubAgentModelCatalogSnapshot Clone(SubAgentModelCatalogSnapshot source) => new()
    {
        ProviderId = source.ProviderId,
        DefaultModel = source.DefaultModel,
        Models = source.Models.Select(static model => new SubAgentModelCatalogItem
        {
            Id = model.Id,
            ProviderId = model.ProviderId,
            Model = model.Model,
            SupportedReasoningEfforts = [.. model.SupportedReasoningEfforts],
            DefaultReasoningEffort = model.DefaultReasoningEffort
        }).ToList()
    };

    public static string Render(SubAgentModelCatalogSnapshot snapshot)
    {
        var builder = new StringBuilder(snapshot.DefaultModel is { } defaultModel
            ? $"By default, children run on `{defaultModel}` with `forkTurns` `none` and on your current model with `forkTurns` `all`.\n"
            : "By default, children run on your current model.\n");

        if (snapshot.Models.Count == 0)
            return builder.Append("No `model` overrides are available.").ToString();

        builder.AppendLine("`model` overrides:");
        foreach (var model in snapshot.Models)
        {
            builder.Append("- `").Append(model.Id).Append('`');
            if (model.SupportedReasoningEfforts.Count > 0)
            {
                builder.Append(". Reasoning efforts: ");
                builder.Append(string.Join(", ", model.SupportedReasoningEfforts.Select(effort =>
                    effort == model.DefaultReasoningEffort
                        ? $"{ToModelToken(effort)} (default)"
                        : ToModelToken(effort))));
            }
            builder.AppendLine();
        }
        return builder.ToString().TrimEnd();
    }

    public static SubAgentInvocationModelOverride? ResolveInvocationOverride(
        SubAgentModelCatalogSnapshot? snapshot,
        string? model,
        string? reasoningEffort,
        string? inheritedProviderId = null,
        string? inheritedModel = null)
    {
        var normalizedModel = NormalizeOptional(model);
        var normalizedEffort = NormalizeOptional(reasoningEffort);
        if (normalizedModel == null && normalizedEffort == null)
            return null;
        if (snapshot == null)
            throw new InvalidOperationException("Subagent model overrides are unavailable because this thread has no SubAgent model choices.");

        SubAgentModelCatalogItem? selected = null;
        if (normalizedModel != null)
        {
            selected = snapshot.Models.FirstOrDefault(candidate =>
                string.Equals(candidate.Id, normalizedModel, StringComparison.OrdinalIgnoreCase));
            if (selected == null)
                throw new InvalidOperationException(BuildUnavailableModelMessage(snapshot));
        }
        else if (!string.IsNullOrWhiteSpace(inheritedModel))
        {
            selected = Find(snapshot, inheritedProviderId, inheritedModel);
        }

        ModelReasoningEffort? effort = null;
        if (normalizedEffort != null)
        {
            if (!TryParseEffort(normalizedEffort, out var parsed))
                throw new InvalidOperationException($"Unknown subagent reasoning effort '{normalizedEffort}'.");
            effort = parsed;
            if (selected != null
                && selected.SupportedReasoningEfforts.Count > 0
                && !selected.SupportedReasoningEfforts.Contains(parsed))
            {
                var supported = string.Join(", ", selected.SupportedReasoningEfforts.Select(ToModelToken));
                throw new InvalidOperationException(
                    $"Model '{selected.Id}' does not support reasoning effort '{normalizedEffort}'. Available efforts: {supported}.");
            }
        }

        return new SubAgentInvocationModelOverride
        {
            ProviderId = normalizedModel == null ? null : selected?.ProviderId,
            Model = normalizedModel == null ? null : selected?.Model,
            Effort = effort
        };
    }

    public static void ValidateInvocationOverride(
        SubAgentModelCatalogSnapshot snapshot,
        SubAgentInvocationModelOverride invocationOverride)
    {
        var model = NormalizeOptional(invocationOverride.Model);
        if (model == null)
            return;
        var selected = Find(snapshot, invocationOverride.ProviderId, model);
        if (selected == null)
            throw new InvalidOperationException(BuildUnavailableModelMessage(snapshot));
        if (invocationOverride.Effort is { } effort
            && selected.SupportedReasoningEfforts.Count > 0
            && !selected.SupportedReasoningEfforts.Contains(effort))
        {
            var supported = string.Join(", ", selected.SupportedReasoningEfforts.Select(ToModelToken));
            throw new InvalidOperationException(
                $"Model '{selected.Id}' does not support reasoning effort '{ToModelToken(effort)}'. Available efforts: {supported}.");
        }
    }

    private static SubAgentModelCatalogItem? Find(
        SubAgentModelCatalogSnapshot snapshot,
        string? providerId,
        string? model) =>
        snapshot.Models.FirstOrDefault(candidate =>
            (providerId == null || string.Equals(candidate.ProviderId, providerId.Trim(), StringComparison.OrdinalIgnoreCase))
            && string.Equals(candidate.Model, model?.Trim(), StringComparison.OrdinalIgnoreCase));

    private static SubAgentModelCatalogItem CreateItem(
        AppConfig config,
        string providerId,
        string model,
        ModelCatalogResult result,
        ModelCatalogEntry? entry)
    {
        var capability = entry == null
            ? null
            : ModelThinkingAdapterResolver.ResolveReasoningCapability(
                config,
                result.ProviderId,
                result.Protocol,
                result.EndPoint,
                entry);
        return new SubAgentModelCatalogItem
        {
            Id = $"{providerId}/{model}",
            ProviderId = providerId,
            Model = model,
            SupportedReasoningEfforts = capability?.SupportedEfforts
                .Select(static option => option.Effort.ToModelReasoningEffort())
                .Distinct()
                .ToList() ?? [],
            DefaultReasoningEffort = capability?.DefaultEffort.ToModelReasoningEffort()
        };
    }

    private static string BuildUnavailableModelMessage(SubAgentModelCatalogSnapshot snapshot)
    {
        var available = snapshot.Models.Count == 0
            ? "none"
            : string.Join(", ", snapshot.Models.Select(static model => model.Id));
        return $"The requested subagent model is not one of the current SubAgent model overrides. Available overrides: {available}.";
    }

    private static bool TryParseEffort(string value, out ModelReasoningEffort effort)
    {
        var normalized = value.Replace("-", string.Empty, StringComparison.Ordinal)
            .Replace("_", string.Empty, StringComparison.Ordinal);
        if (string.Equals(normalized, "xhigh", StringComparison.OrdinalIgnoreCase))
        {
            effort = ModelReasoningEffort.ExtraHigh;
            return true;
        }
        return Enum.TryParse(normalized, true, out effort)
            && Enum.IsDefined(effort);
    }

    private static string ToModelToken(ModelReasoningEffort effort) => effort switch
    {
        ModelReasoningEffort.ExtraHigh => "xhigh",
        _ => effort.ToString().ToLowerInvariant()
    };

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
