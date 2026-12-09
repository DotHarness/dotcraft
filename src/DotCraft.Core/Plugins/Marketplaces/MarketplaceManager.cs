using DotCraft.Configuration;
using Microsoft.Extensions.Logging;

namespace DotCraft.Plugins.Marketplaces;

public sealed record MarketplaceEntry(
    string Name,
    string? DisplayName,
    MarketplaceSourceKind Kind,
    string Source,
    string? Ref,
    IReadOnlyList<string> SparsePaths,
    string MarketplacePath,
    string? Root,
    string? LastUpdated,
    string? Revision,
    bool Removable);

public sealed record MarketplaceAddRequest(
    string Source,
    string? Ref = null,
    IReadOnlyList<string>? SparsePaths = null,
    string? MarketplacePath = null);

public sealed record MarketplaceAddOutcome(MarketplaceEntry Marketplace, bool AlreadyAdded);

public sealed record MarketplaceRemoveOutcome(string Name, string? RemovedRoot);

public sealed record MarketplaceFailure(string Name, string Code, string Message);

public sealed record MarketplaceRefreshOutcome(
    IReadOnlyList<MarketplaceEntry> Marketplaces,
    IReadOnlyList<MarketplaceFailure> Errors);

public sealed class MarketplaceManager
{
    private readonly string _craftHome;
    private readonly string _configPath;
    private readonly IMarketplaceGitFetcher _fetcher;
    private readonly ILogger? _logger;
    private readonly PluginRegistrySyncService _archiveSync;

    public MarketplaceManager(
        string craftHome,
        string? configPath = null,
        IMarketplaceGitFetcher? fetcher = null,
        ILogger? logger = null,
        PluginRegistrySyncService? archiveSync = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(craftHome);
        _craftHome = Path.GetFullPath(craftHome);
        _configPath = string.IsNullOrWhiteSpace(configPath)
            ? Path.Combine(_craftHome, "config.json")
            : Path.GetFullPath(configPath);
        _fetcher = fetcher ?? new MarketplaceGitFetcher(logger);
        _logger = logger;
        _archiveSync = archiveSync ?? new PluginRegistrySyncService(_craftHome);
    }

    public IReadOnlyList<MarketplaceEntry> List() =>
        PluginsConfigPersistence.ReadPluginRegistries(_configPath)
            .Select(ToEntry)
            .Where(entry => entry != null)
            .Select(entry => entry!)
            .ToList();

    public async Task<MarketplaceAddOutcome> AddAsync(MarketplaceAddRequest request, CancellationToken ct)
    {
        var source = MarketplaceSourceParser.Parse(request.Source, request.Ref, request.SparsePaths);
        var marketplacePath = NormalizeMarketplacePath(request.MarketplacePath);
        var configured = PluginsConfigPersistence.ReadPluginRegistries(_configPath).ToList();

        var existingIndex = configured.FindIndex(entry => MatchesSource(entry, source, marketplacePath));
        if (existingIndex >= 0 && TryValidateConfiguredRoot(configured[existingIndex], out var existingName, out var existingDisplayName, out var existingPath))
        {
            var refreshed = Record(configured, existingIndex, existingName, existingDisplayName, source, existingPath, configured[existingIndex].LastRevision);
            return new MarketplaceAddOutcome(refreshed, AlreadyAdded: true);
        }

        if (source.Kind == MarketplaceSourceKind.Local)
        {
            var (name, displayName, documentPath) = MarketplaceDocumentLoader.ValidateRoot(source.Value, marketplacePath);
            EnsureNoNameConflict(configured, name, source, documentPath);
            var index = configured.FindIndex(entry => IsSameName(entry, name));
            return new MarketplaceAddOutcome(
                Record(configured, index, name, displayName, source, documentPath, revision: null),
                AlreadyAdded: false);
        }

        MarketplaceStore.CleanStagingDirectories(_craftHome);
        var staging = MarketplaceStore.CreateStagingDirectory(_craftHome);
        try
        {
            var revision = await _fetcher.FetchAsync(source, staging, ct).ConfigureAwait(false);
            var (name, displayName, documentPath) = MarketplaceDocumentLoader.ValidateRoot(staging, marketplacePath);
            EnsureNoNameConflict(configured, name, source, documentPath);

            var destination = MarketplaceStore.ResolveRoot(_craftHome, name);
            ReplaceRootOrThrow(staging, destination);

            var index = configured.FindIndex(entry => IsSameName(entry, name));
            return new MarketplaceAddOutcome(
                Record(configured, index, name, displayName, source, documentPath, revision),
                AlreadyAdded: false);
        }
        finally
        {
            MarketplaceStore.TryDeleteDirectory(staging);
        }
    }

    public MarketplaceRemoveOutcome Remove(string? name)
    {
        var marketplaceName = name?.Trim();
        if (string.IsNullOrEmpty(marketplaceName))
            throw new MarketplaceException(MarketplaceErrorCodes.NotFound, "Marketplace name is required.");

        var configured = PluginsConfigPersistence.ReadPluginRegistries(_configPath).ToList();
        var index = configured.FindIndex(entry => IsSameName(entry, marketplaceName));
        if (index < 0)
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.NotFound,
                $"Marketplace '{marketplaceName}' is not configured.");
        }

        var removed = configured[index];
        configured.RemoveAt(index);
        PluginsConfigPersistence.WritePluginRegistries(_configPath, configured);

        var source = MarketplaceSourceParser.FromConfigured(removed.SourceType, removed.Url!, removed.Ref, removed.SparsePaths);
        if (IsArchiveSource(source))
        {
            var removedRoot = new PluginRegistryArchiveCache(
                _craftHome,
                (path, message) => _logger?.LogWarning(
                    "{Message} Path: {Path}",
                    message,
                    path)).Remove(
                source.Value,
                NormalizeMarketplacePath(removed.MarketplacePath) ?? MarketplaceDocumentLoader.DefaultMarketplacePath,
                marketplaceName);
            return new MarketplaceRemoveOutcome(marketplaceName, removedRoot);
        }

        if (source.Kind != MarketplaceSourceKind.Git)
            return new MarketplaceRemoveOutcome(marketplaceName, RemovedRoot: null);

        var root = MarketplaceStore.ResolveRoot(_craftHome, marketplaceName);
        var existed = Directory.Exists(root);
        MarketplaceStore.TryDeleteDirectory(root);
        return new MarketplaceRemoveOutcome(marketplaceName, existed ? root : null);
    }

    public async Task<MarketplaceRefreshOutcome> RefreshAsync(
        string? name,
        CancellationToken ct,
        AppConfig.PluginsConfig? pluginsConfig = null)
    {
        var configured = PluginsConfigPersistence.ReadPluginRegistries(_configPath).ToList();
        var marketplaceName = name?.Trim();
        var targets = string.IsNullOrEmpty(marketplaceName)
            ? Enumerable.Range(0, configured.Count).ToList()
            : [configured.FindIndex(entry => IsSameName(entry, marketplaceName))];

        targets.RemoveAll(index => index < 0);

        var refreshed = new List<MarketplaceEntry>();
        var errors = new List<MarketplaceFailure>();
        foreach (var index in targets)
        {
            var entry = configured[index];
            var entryName = entry.Name?.Trim() ?? string.Empty;
            try
            {
                refreshed.Add(await RefreshOneAsync(configured, index, ct).ConfigureAwait(false));
            }
            catch (MarketplaceException ex)
            {
                _logger?.LogWarning(ex, "Failed to refresh marketplace {Marketplace}.", entryName);
                errors.Add(new MarketplaceFailure(entryName, ex.Code, ex.Message));
            }
        }

        var hostSources = PluginSourceRegistryCatalog.ArchiveSourcesFor(new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = pluginsConfig?.DisableDefaultPluginRegistry == true
        });
        foreach (var source in hostSources.DistinctBy(source => (source.Url, source.MarketplacePath)))
        {
            if (configured.Any(entry => MatchesSource(entry,
                    new MarketplaceSource(MarketplaceSourceKind.Archive, source.Url), source.MarketplacePath)))
                continue;

            var entry = HostMarketplaceEntry(source);
            if (!string.IsNullOrEmpty(marketplaceName)
                && !string.Equals(entry.Name, marketplaceName, StringComparison.OrdinalIgnoreCase))
                continue;

            var result = await _archiveSync.SyncAsync(
                source.Url, source.MarketplacePath, entry.Name, force: true, ct, isDefault: source.IsDefault)
                .ConfigureAwait(false);
            if (result.Result is PluginRegistrySyncResult.Activated or PluginRegistrySyncResult.Unchanged)
                refreshed.Add(HostMarketplaceEntry(source));
            else
                errors.Add(new MarketplaceFailure(entry.Name,
                    result.Code ?? MarketplaceErrorCodes.FetchFailed,
                    result.Message ?? $"Marketplace '{entry.Name}' could not be downloaded."));
        }

        if (!string.IsNullOrEmpty(marketplaceName) && refreshed.Count == 0 && errors.Count == 0)
            throw new MarketplaceException(MarketplaceErrorCodes.NotFound,
                $"Marketplace '{marketplaceName}' is not configured.");

        return new MarketplaceRefreshOutcome(refreshed, errors);
    }

    public async Task<MarketplaceRefreshOutcome?> SyncDueGitAsync(CancellationToken ct)
    {
        if (!MarketplaceStore.TryClaimDueCheck(
                _craftHome, PluginSourceRegistryCatalog.ArchiveRefreshInterval, DateTimeOffset.UtcNow))
            return null;

        var configured = PluginsConfigPersistence.ReadPluginRegistries(_configPath).ToList();
        var refreshed = new List<MarketplaceEntry>();
        var errors = new List<MarketplaceFailure>();
        for (var index = 0; index < configured.Count; index++)
        {
            var entry = configured[index];
            var entryName = entry.Name?.Trim() ?? string.Empty;
            try
            {
                if (string.IsNullOrWhiteSpace(entry.Url))
                    continue;
                var source = MarketplaceSourceParser.FromConfigured(entry.SourceType, entry.Url, entry.Ref, entry.SparsePaths);
                if (source.Kind != MarketplaceSourceKind.Git)
                    continue;

                var revision = await _fetcher.ResolveRevisionAsync(source, ct).ConfigureAwait(false);
                if (revision != null
                    && string.Equals(revision, entry.LastRevision, StringComparison.OrdinalIgnoreCase)
                    && TryValidateConfiguredRoot(entry, out _, out _, out _))
                {
                    continue;
                }

                refreshed.Add(await RefreshOneAsync(configured, index, ct).ConfigureAwait(false));
            }
            catch (MarketplaceException ex)
            {
                _logger?.LogWarning(ex, "Failed to sync marketplace {Marketplace}.", entryName);
                errors.Add(new MarketplaceFailure(entryName, ex.Code, ex.Message));
            }
        }

        return new MarketplaceRefreshOutcome(refreshed, errors);
    }

    private MarketplaceEntry HostMarketplaceEntry(PluginRegistrySource source)
    {
        var snapshot = new PluginRegistryArchiveCache(_craftHome).SnapshotRootFor(source.Url, source.MarketplacePath);
        var location = MarketplaceDocumentLoader.Locate(snapshot, source.MarketplacePath);
        var document = location == null ? null : MarketplaceDocumentLoader.TryLoad(location.DocumentPath, out _);
        return new MarketplaceEntry(
            document?.Name?.Trim() ?? source.Name, document?.Interface?.DisplayName,
            MarketplaceSourceKind.Archive, source.Url, null, [], source.MarketplacePath,
            location?.Root, null, null, Removable: false);
    }

    private async Task<MarketplaceEntry> RefreshOneAsync(
        List<AppConfig.PluginRegistryConfig> configured,
        int index,
        CancellationToken ct)
    {
        var entry = configured[index];
        var entryName = entry.Name?.Trim();
        if (string.IsNullOrEmpty(entryName) || string.IsNullOrWhiteSpace(entry.Url))
            throw new MarketplaceException(MarketplaceErrorCodes.SourceInvalid, "Marketplace entry is incomplete.");

        var marketplacePath = NormalizeMarketplacePath(entry.MarketplacePath);
        var source = MarketplaceSourceParser.FromConfigured(entry.SourceType, entry.Url, entry.Ref, entry.SparsePaths);

        if (IsArchiveSource(source))
        {
            var archivePath = marketplacePath ?? MarketplaceDocumentLoader.DefaultMarketplacePath;
            PluginSourceRegistryCatalog.InvalidateArchiveCache(source.Value, archivePath, _craftHome);
            if (File.Exists(source.Value) || Directory.Exists(source.Value))
                return Record(configured, index, entryName, null, source with { Kind = MarketplaceSourceKind.Archive }, archivePath, revision: null);

            var synced = await _archiveSync
                .SyncAsync(source.Value, archivePath, entryName, force: true, ct)
                .ConfigureAwait(false);
            if (synced.Result is not (PluginRegistrySyncResult.Activated or PluginRegistrySyncResult.Unchanged))
            {
                throw new MarketplaceException(
                    synced.Code ?? MarketplaceErrorCodes.FetchFailed,
                    synced.Message ?? $"Marketplace '{entryName}' could not be downloaded.");
            }

            return Record(configured, index, entryName, null, source with { Kind = MarketplaceSourceKind.Archive }, archivePath, revision: null);
        }

        if (source.Kind == MarketplaceSourceKind.Local)
        {
            var (name, displayName, documentPath) = MarketplaceDocumentLoader.ValidateRoot(source.Value, marketplacePath);
            EnsureRefreshKeepsName(entryName, name);
            return Record(configured, index, name, displayName, source, documentPath, revision: null);
        }

        MarketplaceStore.CleanStagingDirectories(_craftHome);
        var staging = MarketplaceStore.CreateStagingDirectory(_craftHome);
        try
        {
            var revision = await _fetcher.FetchAsync(source, staging, ct).ConfigureAwait(false);
            var (name, displayName, documentPath) = MarketplaceDocumentLoader.ValidateRoot(staging, marketplacePath);
            EnsureRefreshKeepsName(entryName, name);
            ReplaceRootOrThrow(staging, MarketplaceStore.ResolveRoot(_craftHome, name));
            return Record(configured, index, name, displayName, source, documentPath, revision);
        }
        finally
        {
            MarketplaceStore.TryDeleteDirectory(staging);
        }
    }

    private MarketplaceEntry Record(
        List<AppConfig.PluginRegistryConfig> configured,
        int index,
        string name,
        string? displayName,
        MarketplaceSource source,
        string marketplacePath,
        string? revision)
    {
        var entry = new AppConfig.PluginRegistryConfig
        {
            Name = name,
            SourceType = ToConfigSourceType(source.Kind),
            Url = source.Value,
            Ref = source.Kind == MarketplaceSourceKind.Git ? source.Ref : null,
            SparsePaths = source.Kind == MarketplaceSourceKind.Git ? [.. source.SparsePathList] : [],
            MarketplacePath = marketplacePath,
            LastUpdated = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"),
            LastRevision = revision
        };

        if (index >= 0)
            configured[index] = entry;
        else
            configured.Add(entry);

        PluginsConfigPersistence.WritePluginRegistries(_configPath, configured);
        return ToEntry(entry, displayName)!;
    }

    private MarketplaceEntry? ToEntry(AppConfig.PluginRegistryConfig entry) => ToEntry(entry, displayNameOverride: null);

    private MarketplaceEntry? ToEntry(AppConfig.PluginRegistryConfig entry, string? displayNameOverride)
    {
        var name = entry.Name?.Trim();
        if (string.IsNullOrEmpty(name) || string.IsNullOrWhiteSpace(entry.Url))
            return null;

        var marketplacePath = NormalizeMarketplacePath(entry.MarketplacePath);
        MarketplaceSource source;
        try
        {
            source = MarketplaceSourceParser.FromConfigured(entry.SourceType, entry.Url, entry.Ref, entry.SparsePaths);
        }
        catch (MarketplaceException)
        {
            return null;
        }

        var location = TryLocateDocument(name, source, marketplacePath, out var displayName);
        return new MarketplaceEntry(
            name,
            displayNameOverride ?? displayName,
            source.Kind,
            source.Value,
            source.Ref,
            source.SparsePathList,
            marketplacePath ?? location?.MarketplacePath ?? MarketplaceDocumentLoader.DefaultMarketplacePath,
            location?.Root,
            entry.LastUpdated,
            entry.LastRevision,
            Removable: true);
    }

    private MarketplaceDocumentLocation? TryLocateDocument(
        string name,
        MarketplaceSource source,
        string? marketplacePath,
        out string? displayName)
    {
        displayName = null;
        try
        {
            var candidate = source.Kind == MarketplaceSourceKind.Git
                ? MarketplaceStore.ResolveRoot(_craftHome, name)
                : source.Value;
            if (!Directory.Exists(candidate))
                return null;

            var location = MarketplaceDocumentLoader.Locate(candidate, marketplacePath);
            if (location == null)
                return null;

            var document = MarketplaceDocumentLoader.TryLoad(location.DocumentPath, out _);
            displayName = string.IsNullOrWhiteSpace(document?.Interface?.DisplayName)
                ? null
                : document!.Interface!.DisplayName!.Trim();
            return location;
        }
        catch (MarketplaceException)
        {
            return null;
        }
    }

    private bool TryValidateConfiguredRoot(
        AppConfig.PluginRegistryConfig entry,
        out string name,
        out string? displayName,
        out string marketplacePath)
    {
        name = string.Empty;
        displayName = null;
        marketplacePath = string.Empty;
        var configuredName = entry.Name?.Trim();
        if (string.IsNullOrEmpty(configuredName) || string.IsNullOrWhiteSpace(entry.Url))
            return false;

        try
        {
            var source = MarketplaceSourceParser.FromConfigured(entry.SourceType, entry.Url, entry.Ref, entry.SparsePaths);
            var root = source.Kind == MarketplaceSourceKind.Git
                ? MarketplaceStore.ResolveRoot(_craftHome, configuredName)
                : source.Value;
            if (!Directory.Exists(root))
                return false;

            (name, displayName, marketplacePath) = MarketplaceDocumentLoader.ValidateRoot(root, NormalizeMarketplacePath(entry.MarketplacePath));
            return true;
        }
        catch (MarketplaceException)
        {
            return false;
        }
    }

    private void ReplaceRootOrThrow(string stagedRoot, string destination)
    {
        try
        {
            MarketplaceStore.ReplaceRoot(stagedRoot, destination);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.FetchFailed,
                $"Failed to install the fetched marketplace: {ex.Message}",
                ex);
        }
    }

    private static void EnsureNoNameConflict(
        List<AppConfig.PluginRegistryConfig> configured,
        string name,
        MarketplaceSource source,
        string marketplacePath)
    {
        if (string.Equals(name, PluginIds.BundledMarketplace, StringComparison.OrdinalIgnoreCase))
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.NameConflict,
                $"Marketplace name '{name}' is reserved for bundled plugins.");
        }

        var existing = configured.FirstOrDefault(entry => IsSameName(entry, name));
        if (existing == null
            || MatchesSource(existing, source, marketplacePath)
            || IsSameOrigin(existing, source))
        {
            return;
        }

        throw new MarketplaceException(
            MarketplaceErrorCodes.NameConflict,
            $"Marketplace '{name}' is already added from a different source; remove it before adding this source.");
    }

    private static bool IsSameOrigin(AppConfig.PluginRegistryConfig entry, MarketplaceSource source)
    {
        if (string.IsNullOrWhiteSpace(entry.Url))
            return false;

        try
        {
            var configured = MarketplaceSourceParser.FromConfigured(
                entry.SourceType,
                entry.Url,
                entry.Ref,
                entry.SparsePaths);
            return configured.Kind == source.Kind
                   && string.Equals(configured.Value, source.Value, StringComparison.Ordinal);
        }
        catch (MarketplaceException)
        {
            return false;
        }
    }

    private static void EnsureRefreshKeepsName(string configuredName, string documentName)
    {
        if (string.Equals(configuredName, documentName, StringComparison.OrdinalIgnoreCase))
            return;

        throw new MarketplaceException(
            MarketplaceErrorCodes.NameConflict,
            $"Marketplace source now declares the name '{documentName}' instead of '{configuredName}'; remove and re-add it.");
    }

    private static bool MatchesSource(
        AppConfig.PluginRegistryConfig entry,
        MarketplaceSource source,
        string? marketplacePath)
    {
        if (string.IsNullOrWhiteSpace(entry.Url))
            return false;
        if (marketplacePath != null
            && !string.Equals(NormalizeMarketplacePath(entry.MarketplacePath), marketplacePath, StringComparison.Ordinal))
            return false;

        try
        {
            return MarketplaceSourceParser
                .FromConfigured(entry.SourceType, entry.Url, entry.Ref, entry.SparsePaths)
                .Matches(source);
        }
        catch (MarketplaceException)
        {
            return false;
        }
    }

    private static bool IsSameName(AppConfig.PluginRegistryConfig entry, string name) =>
        string.Equals(entry.Name?.Trim(), name, StringComparison.OrdinalIgnoreCase);

    private static bool IsArchiveSource(MarketplaceSource source) =>
        source.Kind == MarketplaceSourceKind.Archive
        || (source.Kind == MarketplaceSourceKind.Local && File.Exists(source.Value));

    private static string ToConfigSourceType(MarketplaceSourceKind kind) => kind switch
    {
        MarketplaceSourceKind.Git => "git",
        MarketplaceSourceKind.Local => "local",
        _ => "archive"
    };

    private static string? NormalizeMarketplacePath(string? marketplacePath)
    {
        var trimmed = marketplacePath?.Trim();
        if (string.IsNullOrEmpty(trimmed))
            return null;

        var normalized = trimmed.Replace('\\', '/');
        if (!MarketplaceDocumentLoader.IsSafeRelativePath(normalized))
        {
            throw new MarketplaceException(
                MarketplaceErrorCodes.SourceInvalid,
                "Marketplace document path must be relative and stay inside the marketplace root.");
        }

        return normalized.StartsWith("./", StringComparison.Ordinal) ? normalized[2..] : normalized;
    }
}
