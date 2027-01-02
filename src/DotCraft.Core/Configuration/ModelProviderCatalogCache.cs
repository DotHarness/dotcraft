using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using DotCraft.Agents;

namespace DotCraft.Configuration;

public enum ModelCatalogRefreshStrategy
{
    OnlineIfUncached,
    Online,
    CacheOnly
}

/// <summary>
/// Caches catalogs per provider identity, and keeps serving the last catalog fetched under an identity
/// while refreshing it fails.
/// </summary>
internal sealed class ModelProviderCatalogCache(TimeProvider? timeProvider = null)
{
    internal static readonly TimeSpan CatalogTtl = TimeSpan.FromMinutes(5);
    internal static readonly TimeSpan FailureRetryDelay = TimeSpan.FromSeconds(30);

    private readonly TimeProvider _timeProvider = timeProvider ?? TimeProvider.System;
    private readonly ConcurrentDictionary<string, CacheEntry> _entries = new(StringComparer.Ordinal);

    public static string BuildIdentity(EffectiveModelRuntime runtime)
    {
        ArgumentNullException.ThrowIfNull(runtime);
        return string.Join(
            '\n',
            runtime.ProviderId,
            runtime.BackendId ?? string.Empty,
            runtime.BackendGeneration ?? string.Empty,
            runtime.BackendSettingsJson,
            runtime.Protocol,
            runtime.EndPoint.TrimEnd('/'),
            runtime.AuthMethod,
            runtime.AccountId ?? string.Empty,
            Fingerprint(runtime.ApiKey));
    }

    public async Task<ModelCatalogResult> GetOrFetchAsync(
        string identity,
        ModelCatalogRefreshStrategy refreshStrategy,
        Func<CancellationToken, Task<ModelCatalogResult>> fetchAsync,
        CancellationToken cancellationToken,
        string? accountId = null)
    {
        if (refreshStrategy == ModelCatalogRefreshStrategy.CacheOnly)
        {
            return _entries.TryGetValue(identity, out var existing) && TryRead(existing, out var cached)
                ? cached
                : new ModelCatalogResult { Success = false };
        }

        var entry = _entries.GetOrAdd(identity, static _ => new CacheEntry());
        // The gate also collapses concurrent listings for one identity into a single fetch.
        await entry.Gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (refreshStrategy == ModelCatalogRefreshStrategy.OnlineIfUncached && TryRead(entry, out var cached))
                return cached;

            var result = await fetchAsync(cancellationToken).ConfigureAwait(false);
            if (result.CatalogAccountId is { } catalogAccountId && catalogAccountId != (accountId ?? string.Empty))
                return result;

            var now = _timeProvider.GetUtcNow();
            var previous = entry.State;
            if (result.Success)
            {
                entry.State = new CachedState(Clone(result), now, null, default);
                return result;
            }

            entry.State = new CachedState(previous?.Catalog, previous?.CatalogAt ?? default, Clone(result), now);
            return result.RefreshNotice is not null || previous?.Catalog is null ? result : Clone(previous.Catalog);
        }
        finally
        {
            entry.Gate.Release();
        }
    }

    private bool TryRead(CacheEntry entry, out ModelCatalogResult result)
    {
        var state = entry.State;
        if (state is null)
        {
            result = default!;
            return false;
        }

        var now = _timeProvider.GetUtcNow();
        if (state.Failure is { RefreshNotice: not null } visible && now - state.FailureAt <= FailureRetryDelay)
        { result = Clone(visible); return true; }
        var catalog = state.Catalog;
        if (catalog != null && now - state.CatalogAt <= CatalogTtl)
        {
            result = Clone(catalog);
            return true;
        }

        var failure = state.Failure;
        if (failure != null && now - state.FailureAt <= FailureRetryDelay)
        {
            result = Clone(failure.RefreshNotice is not null ? failure : catalog ?? failure);
            return true;
        }

        result = default!;
        return false;
    }

    private static string Fingerprint(string apiKey) =>
        apiKey.Length == 0
            ? string.Empty
            : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(apiKey)));

    private static ModelCatalogResult Clone(ModelCatalogResult source) => new()
    {
        Success = source.Success,
        ErrorCode = source.ErrorCode,
        ErrorMessage = source.ErrorMessage,
        ProviderId = source.ProviderId,
        Protocol = source.Protocol,
        EndPoint = source.EndPoint,
        CatalogAccountId = source.CatalogAccountId,
        Source = source.Source, RefreshedAt = source.RefreshedAt, RefreshNotice = source.RefreshNotice,
        Models = source.Models
            .Select(static model => new ModelCatalogEntry
            {
                Id = model.Id,
                DisplayName = model.DisplayName,
                OwnedBy = model.OwnedBy,
                CreatedAt = model.CreatedAt,
                Reasoning = model.Reasoning, ContextWindow = model.ContextWindow, MaxOutputTokens = model.MaxOutputTokens,
                SupportedProtocols = model.SupportedProtocols, DefaultProtocol = model.DefaultProtocol,
                InputModalities = model.InputModalities, Pricing = model.Pricing, SpeedModes = model.SpeedModes
            })
            .ToList()
    };

    private sealed record CachedState(
        ModelCatalogResult? Catalog,
        DateTimeOffset CatalogAt,
        ModelCatalogResult? Failure,
        DateTimeOffset FailureAt);

    private sealed class CacheEntry
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);

        private CachedState? _state;

        public CachedState? State
        {
            get => Volatile.Read(ref _state);
            set => Volatile.Write(ref _state, value);
        }
    }
}
