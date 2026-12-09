using System.Buffers;
using System.Diagnostics;
using Microsoft.Extensions.Logging;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;

namespace DotCraft.Plugins;

/// <summary>
/// Copies catalog plugin directories into a plugin root.
/// </summary>
public sealed class BuiltInPluginDeployer(
    string pluginsPath,
    IReadOnlyList<string>? sourceRoots = null,
    AppConfig.PluginsConfig? pluginsConfig = null,
    string? userDataPath = null,
    ILogger? logger = null,
    PluginEntryStaging? entryStaging = null)
{
    public const string MarkerFile = ManagedPluginMarker.FileName;

    private const string EntryManifestPath = ".codex-plugin/plugin.json";

    private static readonly JsonSerializerOptions EntryManifestJsonOptions = new() { WriteIndented = true };

    public IReadOnlyList<PluginDiagnostic> Deploy()
        => DeployCore(targetKeys: null, updateOnly: false, requireSourceIdentity: false).Diagnostics;

    public IReadOnlyList<PluginDiagnostic> DeployPlugin(string pluginKey)
        => DeployPlugins([pluginKey]);

    public IReadOnlyList<PluginDiagnostic> DeployPlugins(IReadOnlyCollection<string> pluginKeys)
    {
        var targets = pluginKeys.ToHashSet(StringComparer.OrdinalIgnoreCase);
        return targets.Count == 0
            ? []
            : DeployCore(targets, updateOnly: false, requireSourceIdentity: false).Diagnostics;
    }

    public (bool Updated, Func<PluginDiagnostic?>? CarryTrust) RefreshPlugin(
        string pluginKey,
        List<PluginDiagnostic> diagnostics,
        bool requireSourceIdentity = false,
        CancellationToken cancellationToken = default)
    {
        var outcome = DeployCore(
            new HashSet<string>(StringComparer.OrdinalIgnoreCase) { pluginKey },
            updateOnly: true,
            requireSourceIdentity,
            cancellationToken);
        diagnostics.AddRange(outcome.Diagnostics);
        return (outcome.Updated, outcome.CarryTrust);
    }

    public IReadOnlyList<string> GetPendingUpdates(
        List<PluginDiagnostic> diagnostics,
        string? marketplaceName = null,
        bool requireSourceIdentity = false)
    {
        var sources = DiscoverSources(diagnostics);

        var pending = new List<string>();
        foreach (var source in sources)
        {
            if (marketplaceName != null
                && !string.Equals(source.MarketplaceName, marketplaceName, StringComparison.OrdinalIgnoreCase))
                continue;

            var targetRoot = Path.Combine(pluginsPath, source.Manifest.Id);
            try
            {
                var marker = ManagedPluginMarker.Read(targetRoot);
                if (marker == null || !MatchesInstalledSource(marker, source, requireSourceIdentity))
                    continue;

                var installed = PluginManifestParser.Load(targetRoot);
                diagnostics.AddRange(installed.Diagnostics);
                if (installed.Manifest == null
                    || source.Manifest.Channel?.GetCompatibilityError() != null
                    || marker == BuildMarker(source, marker))
                    continue;

                if (IsValidUpdate(source, diagnostics))
                    pending.Add(source.Key);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                diagnostics.Add(DeploymentFailure(source.Manifest.Id, targetRoot, "check", exception));
            }
        }

        return pending;
    }

    public static bool InstallChannelSeed(
        string sourceRoot, string pluginsRoot, string pluginId, AppConfig.PluginsConfig config)
    {
        var source = PluginManifestParser.Load(sourceRoot).Manifest;
        if (source?.Channel == null || !PluginIds.EqualsCanonical(source.Id, pluginId))
            return false;

        return WithPluginsRootLock(pluginsRoot, () =>
        {
            var destination = Path.Combine(pluginsRoot, PluginIds.Canonicalize(pluginId));
            if (Directory.Exists(destination))
                return false;
            var official = PluginSourceRegistryCatalog.ArchiveSourcesFor(config).FirstOrDefault(s => s.IsDefault);
            var marker = new ManagedPluginMarker(
                BuildFingerprint(sourceRoot, channel: true),
                official == null ? null : "dotcraft-official",
                official?.CanonicalSourceIdentity(),
                Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(pluginsRoot);
            ReplacePluginDirectory(sourceRoot, destination, marker.Format(), CancellationToken.None, channel: true, entryManifest: null);
            return true;
        });
    }

    public static bool IsManagedBuiltInPluginRoot(string pluginRoot) =>
        File.Exists(Path.Combine(pluginRoot, MarkerFile));

    internal static T WithPluginsRootLock<T>(
        string pluginsRoot,
        Func<T> action,
        ILogger? logger = null,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var identity = Path.TrimEndingDirectorySeparator(Path.GetFullPath(pluginsRoot));
        if (OperatingSystem.IsWindows()) identity = identity.ToUpperInvariant();
        using var mutex = new Mutex(false, "DotCraft.PluginDeploy." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity))));
        var timer = Stopwatch.StartNew();
        var acquired = false;
        try
        {
            if (cancellationToken.CanBeCanceled)
            {
                while (!mutex.WaitOne(TimeSpan.FromMilliseconds(100)))
                    cancellationToken.ThrowIfCancellationRequested();
                acquired = true;
            }
            else
            {
                mutex.WaitOne();
                acquired = true;
            }
        }
        catch (AbandonedMutexException)
        {
            acquired = true;
        }

        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            logger?.LogInformation("Startup stage {Stage} completed in {ElapsedMs}ms",
                "plugin-deploy-mutex-wait", timer.Elapsed.TotalMilliseconds);
            return action();
        }
        finally
        {
            if (acquired)
                mutex.ReleaseMutex();
        }
    }

    private (bool Updated, IReadOnlyList<PluginDiagnostic> Diagnostics, Func<PluginDiagnostic?>? CarryTrust) DeployCore(
        IReadOnlySet<string>? targetKeys,
        bool updateOnly,
        bool requireSourceIdentity,
        CancellationToken cancellationToken = default) =>
        WithPluginsRootLock(
            pluginsPath,
            () => DeployCoreLocked(targetKeys, updateOnly, requireSourceIdentity, cancellationToken),
            logger,
            cancellationToken);

    private (bool Updated, IReadOnlyList<PluginDiagnostic> Diagnostics, Func<PluginDiagnostic?>? CarryTrust) DeployCoreLocked(
        IReadOnlySet<string>? targetKeys,
        bool updateOnly,
        bool requireSourceIdentity,
        CancellationToken cancellationToken)
    {
        var timer = Stopwatch.StartNew();
        var fingerprintMs = 0d;
        var replaceMs = 0d;
        var fingerprintCount = 0;
        var replaceCount = 0;
        Func<PluginDiagnostic?>? carryTrust = null;
        var diagnostics = new List<PluginDiagnostic>();
        var sources = DiscoverSources(diagnostics);
        logger?.LogInformation("Startup stage {Stage} completed in {ElapsedMs}ms",
            "plugin-deploy-source-discovery", timer.Elapsed.TotalMilliseconds);
        var pending = targetKeys == null
            ? null
            : new HashSet<string>(targetKeys, StringComparer.OrdinalIgnoreCase);

        if (!updateOnly)
            Directory.CreateDirectory(pluginsPath);
        foreach (var source in sources)
        {
            if (pending != null && !pending.Remove(source.Key))
                continue;

            var pluginId = source.Manifest.Id;
            var pluginDir = Path.Combine(pluginsPath, pluginId);
            var markerPath = Path.Combine(pluginDir, MarkerFile);
            if (Directory.Exists(pluginDir) && !File.Exists(markerPath))
            {
                if (!updateOnly)
                {
                    diagnostics.Add(PluginDiagnostic.Info(
                        "BuiltInPluginUserOwned",
                        $"Built-in plugin '{pluginId}' was not deployed because the target directory is user-owned.",
                        pluginId,
                        path: pluginDir));
                }
                continue;
            }

            try
            {
                cancellationToken.ThrowIfCancellationRequested();
                var installedMarker = ManagedPluginMarker.Read(pluginDir);
                PluginManifest? installedManifest = null;
                if (updateOnly)
                {
                    if (installedMarker == null
                        || !MatchesInstalledSource(installedMarker, source, requireSourceIdentity))
                        continue;

                    var installed = PluginManifestParser.Load(pluginDir);
                    diagnostics.AddRange(installed.Diagnostics);
                    installedManifest = installed.Manifest;
                    if (installedManifest == null || !IsValidUpdate(source, diagnostics))
                        continue;
                    if (source.Manifest.Channel?.GetCompatibilityError() is { } reason)
                    {
                        diagnostics.Add(PluginDiagnostic.Warning(reason,
                            "The channel plugin update is not compatible with this host.", pluginId));
                        continue;
                    }
                }
                else if (installedMarker != null
                    && !MatchesInstalledSource(installedMarker, source, requireSourceIdentity: false))
                {
                    diagnostics.Add(PluginDiagnostic.Error(
                        "PluginInstalledFromOtherSource",
                        $"Plugin '{pluginId}' is already installed from another source. Remove it before installing '{source.Key}'.",
                        pluginId,
                        path: pluginDir));
                    continue;
                }

                timer.Restart();
                var marker = BuildMarker(source, installedMarker);
                fingerprintMs += timer.Elapsed.TotalMilliseconds;
                fingerprintCount++;
                if (installedMarker == marker)
                    continue;

                var previousFingerprint = installedManifest?.Dotnet != null
                    && source.Manifest.Dotnet != null
                    && HasSameRecordedSource(installedMarker!, source)
                        ? DotNetExtensionFingerprint.Compute(installedManifest)
                        : null;

                timer.Restart();
                ReplacePluginDirectory(source.PluginRoot, pluginDir, marker.Format(), cancellationToken, source.Manifest.Channel != null, source.EntryManifest);
                replaceMs += timer.Elapsed.TotalMilliseconds;
                replaceCount++;
                if (previousFingerprint != null && !string.IsNullOrWhiteSpace(userDataPath))
                {
                    var configPath = Path.Combine(userDataPath, "config.json");
                    var updatedFingerprint = DotNetExtensionFingerprint.Compute(pluginDir);
                    carryTrust = () => CarryDotnetTrust(configPath, pluginId, pluginDir, previousFingerprint, updatedFingerprint);
                }
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                diagnostics.Add(DeploymentFailure(pluginId, pluginDir, "replace", exception));
            }
        }

        if (!updateOnly)
        {
            foreach (var missing in (pending ?? []).OrderBy(key => key, StringComparer.Ordinal))
            {
                diagnostics.Add(PluginDiagnostic.Warning(
                    "BuiltInPluginNotFound",
                    $"Built-in plugin '{missing}' was not found.",
                    PluginIds.IdFromKey(missing)));
            }
        }

        logger?.LogInformation(
            "Startup stage {Stage} completed in {ElapsedMs}ms across {Count} plugins",
            "plugin-deploy-fingerprint", fingerprintMs, fingerprintCount);
        logger?.LogInformation(
            "Startup stage {Stage} completed in {ElapsedMs}ms across {Count} plugins",
            "plugin-deploy-replace", replaceMs, replaceCount);
        return (replaceCount > 0, diagnostics, carryTrust);
    }

    private static bool IsValidUpdate(BuiltInPluginSource source, List<PluginDiagnostic> diagnostics)
    {
        if (source.Manifest.Dotnet is { } dotnet && !PluginHostVersion.Current.Satisfies(dotnet.MinHostVersion))
        {
            diagnostics.Add(PluginDiagnostic.Warning(
                "PluginUpdateRequiresNewerHost",
                $"The update for plugin '{source.Manifest.Id}' requires DotCraft {dotnet.MinHostVersion} or later.",
                source.Manifest.Id));
            return false;
        }

        return !source.Diagnostics.Any(diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error);
    }

    private static bool HasSameRecordedSource(ManagedPluginMarker marker, BuiltInPluginSource source) =>
        source.MarketplaceName == null
        || (!string.IsNullOrWhiteSpace(marker.SourceIdentity)
            && string.Equals(marker.SourceIdentity, source.SourceIdentity, StringComparison.Ordinal));

    private static PluginDiagnostic? CarryDotnetTrust(
        string configPath,
        string pluginId,
        string pluginDir,
        string previousFingerprint,
        string updatedFingerprint)
    {
        try
        {
            DotNetExtensionTrust.CarryPersistedGrant(configPath, pluginId, previousFingerprint, updatedFingerprint);
            return null;
        }
        catch (Exception exception) when (exception is IOException
                                              or UnauthorizedAccessException
                                              or InvalidOperationException
                                              or PluginTrustPersistenceException)
        {
            return PluginDiagnostic.Warning(
                "PluginTrustNotCarried",
                $"Plugin '{pluginId}' was updated, but its trust could not be carried to the new version: {exception.Message}",
                pluginId,
                path: pluginDir);
        }
    }

    private List<BuiltInPluginSource> DiscoverSources(List<PluginDiagnostic> diagnostics)
    {
        var sources = new List<BuiltInPluginSource>();
        foreach (var source in BuiltInPluginSourceResolver.Discover(sourceRoots, diagnostics, pluginsConfig, userDataPath))
        {
            if (source.Remote == null)
                sources.Add(source);
            else if (entryStaging?.PluginRootFor(source.Key) is { } fetchedRoot
                     && PluginSourceRegistryCatalog.ResolveFetched(source, fetchedRoot, diagnostics) is { } fetched)
                sources.Add(fetched);
        }

        return sources;
    }

    internal static bool MatchesInstalledSource(
        ManagedPluginMarker marker,
        BuiltInPluginSource source,
        bool requireSourceIdentity)
    {
        if (!PluginIds.KeysEqual(PluginIds.Key(source.Manifest.Id, marker.MarketplaceName), source.Key))
            return false;

        if (source.MarketplaceName == null)
            return true;

        if (string.IsNullOrWhiteSpace(marker.SourceIdentity))
            return !requireSourceIdentity;

        return string.Equals(marker.SourceIdentity, source.SourceIdentity, StringComparison.Ordinal);
    }

    private static PluginDiagnostic DeploymentFailure(string pluginId, string path, string phase, Exception exception) =>
        PluginDiagnostic.Error(
            "BuiltInPluginDeployFailed",
            $"Plugin '{pluginId}' could not be deployed: {exception.Message}",
            pluginId,
            path: path,
            parameters: new Dictionary<string, System.Text.Json.JsonElement>
            {
                ["phase"] = System.Text.Json.JsonSerializer.SerializeToElement(phase),
                ["failureType"] = System.Text.Json.JsonSerializer.SerializeToElement(exception.GetType().Name)
            });

    private static void ReplacePluginDirectory(
        string sourceRoot,
        string targetRoot,
        string markerText,
        CancellationToken cancellationToken,
        bool channel,
        JsonObject? entryManifest)
    {
        var parent = Path.GetDirectoryName(targetRoot)!;
        var tempRoot = Path.Combine(parent, $".{Path.GetFileName(targetRoot)}.{Guid.NewGuid():N}.tmp");
        var backupRoot = Path.Combine(parent, $".{Path.GetFileName(targetRoot)}.{Guid.NewGuid():N}.bak");
        var committed = false;
        try
        {
            if (channel)
                PluginContentTree.CopyAndFingerprint(sourceRoot, tempRoot, [], IncludeChannelFile);
            else
                CopyDirectory(sourceRoot, tempRoot, cancellationToken);
            if (entryManifest != null)
            {
                var manifestPath = Path.Combine(tempRoot, EntryManifestPath);
                Directory.CreateDirectory(Path.GetDirectoryName(manifestPath)!);
                File.WriteAllText(manifestPath, entryManifest.ToJsonString(EntryManifestJsonOptions));
            }
            File.WriteAllText(Path.Combine(tempRoot, MarkerFile), markerText);
            cancellationToken.ThrowIfCancellationRequested();

            if (Directory.Exists(targetRoot))
                PluginDirectoryMover.Move(targetRoot, backupRoot);
            try
            {
                PluginDirectoryMover.Move(tempRoot, targetRoot);
                committed = true;
            }
            catch
            {
                if (!Directory.Exists(targetRoot) && Directory.Exists(backupRoot))
                    PluginDirectoryMover.Move(backupRoot, targetRoot);
                throw;
            }
        }
        finally
        {
            TryDeleteDirectory(tempRoot);
            if (committed)
                TryDeleteDirectory(backupRoot);
        }
    }

    private static void TryDeleteDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path))
                Directory.Delete(path, recursive: true);
        }
        catch
        {
        }
    }

    private static void CopyDirectory(string sourceRoot, string targetRoot, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(targetRoot);
        foreach (var sourceDirectory in Directory.GetDirectories(sourceRoot, "*", SearchOption.AllDirectories))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (IsVersionControlPath(NormalizeRelativePath(sourceRoot, sourceDirectory)))
                continue;
            var relativePath = Path.GetRelativePath(sourceRoot, sourceDirectory);
            Directory.CreateDirectory(Path.Combine(targetRoot, relativePath));
        }

        foreach (var sourceFile in Directory.GetFiles(sourceRoot, "*", SearchOption.AllDirectories))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (string.Equals(Path.GetFileName(sourceFile), MarkerFile, StringComparison.OrdinalIgnoreCase)
                || IsVersionControlPath(NormalizeRelativePath(sourceRoot, sourceFile)))
                continue;

            var relativePath = Path.GetRelativePath(sourceRoot, sourceFile);
            var targetFile = Path.Combine(targetRoot, relativePath);
            Directory.CreateDirectory(Path.GetDirectoryName(targetFile)!);
            File.Copy(sourceFile, targetFile, overwrite: true);
        }
    }

    private static ManagedPluginMarker BuildMarker(BuiltInPluginSource source, ManagedPluginMarker? existing) =>
        new(BuildFingerprint(source.PluginRoot, source.Manifest.Channel != null, source.EntryManifest), source.MarketplaceName, source.SourceIdentity,
            source.Manifest.Channel == null ? null : existing?.ChannelInstallationId ?? Guid.NewGuid().ToString("N"));

    private static bool IncludeChannelFile(string relativePath) => relativePath != MarkerFile && relativePath != ChannelPluginInstallation.FileName;

    internal static string BuildFingerprint(string sourceRoot, bool channel, JsonObject? entryManifest = null)
    {
        if (channel)
            return "filesystem;sha256:" + PluginContentTree.Fingerprint(sourceRoot, [], IncludeChannelFile);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        foreach (var sourceFile in Directory.GetFiles(sourceRoot, "*", SearchOption.AllDirectories)
                     .Where(file => !string.Equals(Path.GetFileName(file), MarkerFile, StringComparison.OrdinalIgnoreCase)
                                    && !IsVersionControlPath(NormalizeRelativePath(sourceRoot, file)))
                     .OrderBy(file => NormalizeRelativePath(sourceRoot, file), StringComparer.Ordinal))
        {
            var relativePath = NormalizeRelativePath(sourceRoot, sourceFile);
            AppendUtf8(hash, relativePath);
            AppendFileBytes(hash, sourceFile);
        }

        if (entryManifest != null)
        {
            AppendUtf8(hash, EntryManifestPath);
            AppendUtf8(hash, entryManifest.ToJsonString());
        }

        return $"filesystem;sha256:{Convert.ToHexString(hash.GetHashAndReset())}";
    }

    private static bool IsVersionControlPath(string relativePath) =>
        relativePath == ".git" || relativePath.StartsWith(".git/", StringComparison.Ordinal);

    private static string NormalizeRelativePath(string root, string path) =>
        Path.GetRelativePath(root, path)
            .Replace(Path.DirectorySeparatorChar, '/')
            .Replace(Path.AltDirectorySeparatorChar, '/');

    private static void AppendUtf8(IncrementalHash hash, string value)
    {
        hash.AppendData(Encoding.UTF8.GetBytes(value));
        hash.AppendData([0]);
    }

    private static void AppendFileBytes(IncrementalHash hash, string path)
    {
        var buffer = ArrayPool<byte>.Shared.Rent(81920);
        try
        {
            using var stream = File.OpenRead(path);
            int bytesRead;
            while ((bytesRead = stream.Read(buffer, 0, buffer.Length)) > 0)
                hash.AppendData(buffer.AsSpan(0, bytesRead));
            hash.AppendData([0]);
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }
}
