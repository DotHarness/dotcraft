using System.IO.Compression;
using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Tests.Runtime.Plugins;
using Xunit;

namespace DotCraft.Core.Tests.Plugins;

public sealed class PluginManagedUpdateTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"plugin_update_{Guid.NewGuid():N}");
    private readonly AppConfig.PluginsConfig _plugins = new() { DisableDefaultPluginRegistry = true };
    private string Sources => Path.Combine(_root, "sources");
    private string Installed => Path.Combine(_root, "installed");

    [Fact]
    public void Discovery_DoesNotWriteManagedInstallationWhenSourceChanges()
    {
        WritePlugin("demo", "old");
        new BuiltInPluginDeployer(Installed, [Sources], _plugins).DeployPlugin("demo@dotcraft-bundled");
        WritePlugin("demo", "new");
        using var occupied = File.Open(Path.Combine(Installed, "demo", BuiltInPluginDeployer.MarkerFile),
            FileMode.Open, FileAccess.Read, FileShare.None);

        var discovery = new PluginDiscoveryService(Installed, [Sources])
            .DiscoverAll(new AppConfig { Plugins = _plugins }, _root, Path.Combine(_root, "workspace", ".craft"));

        Assert.DoesNotContain(discovery.Diagnostics, diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error);
        Assert.Equal("old", Assert.Single(discovery.Plugins).Manifest.DisplayName);
        Assert.Equal("old", File.ReadAllText(Path.Combine(Installed, "demo", "content.txt")));
    }

    [Fact]
    public void RefreshPlugin_WhenRemovedBeforeCommit_DoesNotReinstall()
    {
        WritePlugin("demo", "old");
        var deployer = new BuiltInPluginDeployer(Installed, [Sources], _plugins);
        deployer.DeployPlugin("demo@dotcraft-bundled");

        WritePlugin("demo", "new");
        var diagnostics = new List<PluginDiagnostic>();
        var pending = deployer.GetPendingUpdates(diagnostics, requireSourceIdentity: true);
        Assert.Equal(["demo@dotcraft-bundled"], pending);

        PluginDirectoryDeleter.Delete(Path.Combine(Installed, "demo"), Path.Combine(_root, "tmp"));
        Assert.False(Directory.Exists(Path.Combine(Installed, "demo")));

        var updated = deployer.RefreshPlugin("demo@dotcraft-bundled", diagnostics, requireSourceIdentity: true);

        Assert.False(updated.Updated);
        Assert.False(Directory.Exists(Path.Combine(Installed, "demo")));
        Assert.DoesNotContain(diagnostics, diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error);
    }

    [Fact]
    public void RefreshPlugin_WithRequireSourceIdentity_SkipsDifferentOrUnboundMarketplaceSource()
    {
        var marketplaceA = Path.Combine(_root, "marketplace-a");
        var marketplaceB = Path.Combine(_root, "marketplace-b");
        WriteLocalMarketplace(marketplaceA, "team-mp", "shared", "from-a");
        WriteLocalMarketplace(marketplaceB, "team-mp", "shared", "from-b");

        var configA = CreateLocalMarketplaceConfig("team-mp", marketplaceA);
        new BuiltInPluginDeployer(Installed, [], configA).DeployPlugin("shared@team-mp");
        Assert.Equal("from-a", File.ReadAllText(Path.Combine(Installed, "shared", "content.txt")));

        var configB = CreateLocalMarketplaceConfig("team-mp", marketplaceB);
        var deployerB = new BuiltInPluginDeployer(Installed, [], configB);
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Empty(deployerB.GetPendingUpdates(diagnostics, requireSourceIdentity: true));
        Assert.False(deployerB.RefreshPlugin("shared@team-mp", diagnostics, requireSourceIdentity: true).Updated);
        Assert.Equal("from-a", File.ReadAllText(Path.Combine(Installed, "shared", "content.txt")));

        var markerPath = Path.Combine(Installed, "shared", BuiltInPluginDeployer.MarkerFile);
        var legacyLines = File.ReadAllLines(markerPath)
            .Where(line => !line.StartsWith("source=", StringComparison.Ordinal))
            .ToArray();
        File.WriteAllText(markerPath, string.Join('\n', legacyLines));

        WriteLocalMarketplace(marketplaceA, "team-mp", "shared", "from-a-v2");
        var deployerA = new BuiltInPluginDeployer(Installed, [], configA);
        Assert.Empty(deployerA.GetPendingUpdates(diagnostics, requireSourceIdentity: true));
        Assert.False(deployerA.RefreshPlugin("shared@team-mp", diagnostics, requireSourceIdentity: true).Updated);
        Assert.Equal("from-a", File.ReadAllText(Path.Combine(Installed, "shared", "content.txt")));
    }

    [Fact]
    public void DeployPlugin_HashesRegistrySourceIdentityWithoutPersistingQueryToken()
    {
        const string signedUrl = "https://registry.test/archive.zip?sig=secret-token-123";
        const string marketplacePath = ".craft/plugins/marketplace.json";
        var craftHome = Path.Combine(_root, "craft-home");
        var pluginsConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = "signed-mp",
                    SourceType = "archive",
                    Url = signedUrl,
                    MarketplacePath = marketplacePath
                }
            ]
        };

        var cache = new PluginRegistryArchiveCache(craftHome);
        cache.Activate(signedUrl, marketplacePath, CreateRegistryArchive("signed-mp", "signed-demo", "v1"));
        var deployer = new BuiltInPluginDeployer(Installed, [], pluginsConfig, craftHome);
        deployer.DeployPlugin("signed-demo@signed-mp");

        var markerText = File.ReadAllText(Path.Combine(Installed, "signed-demo", BuiltInPluginDeployer.MarkerFile));
        Assert.Contains("source=archive|", markerText, StringComparison.Ordinal);
        Assert.DoesNotContain("secret-token-123", markerText, StringComparison.Ordinal);
        Assert.DoesNotContain("registry.test", markerText, StringComparison.Ordinal);

        cache.Activate(signedUrl, marketplacePath, CreateRegistryArchive("signed-mp", "signed-demo", "v2"));
        var diagnostics = new List<PluginDiagnostic>();
        Assert.True(deployer.RefreshPlugin("signed-demo@signed-mp", diagnostics, requireSourceIdentity: true).Updated);
        Assert.Equal("v2", File.ReadAllText(Path.Combine(Installed, "signed-demo", "content.txt")));
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void RefreshPlugin_CarriesDotNetTrustOnlyWhenPreviouslyGrantedAndSourceRecorded(
        bool trustedBefore,
        bool hasRecordedSource)
    {
        var marketplace = Path.Combine(_root, "marketplace");
        var source = Path.Combine(marketplace, "plugins");
        WriteLocalMarketplace(marketplace, "team-mp", "demo", "v1");
        WriteDotNetPlugin(source, "demo", "1.0.0");
        var config = CreateLocalMarketplaceConfig("team-mp", marketplace);
        var deployer = new BuiltInPluginDeployer(Installed, [], config, _root);
        deployer.DeployPlugin("demo@team-mp");
        var installedRoot = Path.Combine(Installed, "demo");
        var previousFingerprint = DotNetExtensionFingerprint.Compute(installedRoot);
        var trust = new DotNetExtensionTrustConfigStore(
            DotNetExtensionTrustConfigStore.PathForConfig(Path.Combine(_root, "config.json")));
        if (trustedBefore)
            trust.SetTrusted("demo", previousFingerprint, isTrusted: true);
        if (!hasRecordedSource)
        {
            var marker = ManagedPluginMarker.Read(installedRoot)! with { SourceIdentity = null };
            File.WriteAllText(Path.Combine(installedRoot, BuiltInPluginDeployer.MarkerFile), marker.Format());
        }

        WriteDotNetPlugin(source, "demo", "2.0.0");
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Equal(["demo@team-mp"], deployer.GetPendingUpdates(diagnostics, requireSourceIdentity: hasRecordedSource));

        var refresh = deployer.RefreshPlugin("demo@team-mp", diagnostics, requireSourceIdentity: hasRecordedSource);

        Assert.True(refresh.Updated);
        Assert.Equal("2.0.0", PluginManifestParser.Load(installedRoot).Manifest?.Version);
        Assert.Null(refresh.CarryTrust?.Invoke());
        var updatedFingerprint = DotNetExtensionFingerprint.Compute(installedRoot);
        Assert.NotEqual(previousFingerprint, updatedFingerprint);
        var grants = trust.Read().GetValueOrDefault("demo") ?? new HashSet<string>();
        Assert.Equal(trustedBefore, grants.Contains(previousFingerprint));
        Assert.Equal(trustedBefore && hasRecordedSource, grants.Contains(updatedFingerprint));
    }

    [Fact]
    public void RefreshPlugin_KeepsDotNetPluginWhenUpdateNeedsNewerHost()
    {
        WriteDotNetPlugin(Sources, "demo", "1.0.0");
        var deployer = new BuiltInPluginDeployer(Installed, [Sources], _plugins, _root);
        deployer.DeployPlugin("demo@dotcraft-bundled");
        WriteDotNetPlugin(Sources, "demo", "2.0.0", minHostVersion: "999.0.0");
        var diagnostics = new List<PluginDiagnostic>();

        Assert.Empty(deployer.GetPendingUpdates(diagnostics, requireSourceIdentity: true));
        Assert.False(deployer.RefreshPlugin("demo@dotcraft-bundled", diagnostics, requireSourceIdentity: true).Updated);

        Assert.Contains(diagnostics, diagnostic => diagnostic.Code == "PluginUpdateRequiresNewerHost");
        Assert.Equal("1.0.0", PluginManifestParser.Load(Path.Combine(Installed, "demo")).Manifest?.Version);
    }

    [Fact]
    public void RefreshPlugin_KeepsInstalledVersionWhenCandidateFailsPreflight()
    {
        const string key = "demo@dotcraft-bundled";
        WriteDotNetPlugin(Sources, "demo", "1.0.0");
        var deployer = new BuiltInPluginDeployer(Installed, [Sources], _plugins);
        Assert.Empty(deployer.DeployPlugin(key));
        WriteDotNetPlugin(Sources, "demo", "2.0.0");
        File.Delete(Path.Combine(Sources, "demo", "dotnet", "demo.deps.json"));
        var diagnostics = new List<PluginDiagnostic>();

        Assert.Empty(deployer.GetPendingUpdates(diagnostics));
        Assert.False(deployer.RefreshPlugin(key, diagnostics).Updated);
        Assert.Contains(diagnostics, diagnostic => diagnostic.Code == DotNetExtensionDiagnosticCodes.DependencyManifestMissing);
        Assert.Equal("1.0.0", PluginManifestParser.Load(Path.Combine(Installed, "demo")).Manifest?.Version);
    }

    [Fact]
    public async Task RefreshPlugin_WhenCanceledWhileWaitingForPluginsRootLock_ThrowsWithoutModifyingInstalledPlugin()
    {
        WritePlugin("demo", "old");
        var deployer = new BuiltInPluginDeployer(Installed, [Sources], _plugins);
        deployer.DeployPlugin("demo@dotcraft-bundled");
        WritePlugin("demo", "new");

        using var lockHeld = new ManualResetEventSlim();
        using var releaseLock = new ManualResetEventSlim();
        var holder = Task.Run(() =>
            BuiltInPluginDeployer.WithPluginsRootLock(Installed, () =>
            {
                lockHeld.Set();
                releaseLock.Wait(TimeSpan.FromSeconds(10));
                return true;
            }));

        Assert.True(lockHeld.Wait(TimeSpan.FromSeconds(5)));
        using var cts = new CancellationTokenSource();
        var refreshTask = Task.Run(() =>
            deployer.RefreshPlugin("demo@dotcraft-bundled", [], requireSourceIdentity: true, cts.Token));
        try
        {
            await Task.Delay(50);
            cts.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(
                () => refreshTask.WaitAsync(TimeSpan.FromSeconds(5)));
        }
        finally
        {
            releaseLock.Set();
            await holder;
        }

        Assert.Equal("old", File.ReadAllText(Path.Combine(Installed, "demo", "content.txt")));
    }

    private static byte[] CreateRegistryArchive(string marketplaceName, string pluginId, string content)
    {
        using var stream = new MemoryStream();
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            WriteZipEntry(archive, "repo/.craft/plugins/marketplace.json", $$"""
                {
                  "name": "{{marketplaceName}}",
                  "plugins": [
                    {
                      "name": "{{pluginId}}",
                      "source": { "source": "local", "path": "./plugins/{{pluginId}}" },
                      "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
                      "category": "Testing"
                    }
                  ]
                }
                """);
            WriteZipEntry(archive, $"repo/plugins/{pluginId}/.craft-plugin/plugin.json", $$"""
                {
                  "schemaVersion": 1,
                  "id": "{{pluginId}}",
                  "version": "1.0.0",
                  "displayName": "{{content}}",
                  "description": "Registry plugin fixture.",
                  "interface": { "displayName": "{{content}}" }
                }
                """);
            WriteZipEntry(archive, $"repo/plugins/{pluginId}/content.txt", content);
        }

        return stream.ToArray();
    }

    private static void WriteZipEntry(ZipArchive archive, string path, string text)
    {
        var entry = archive.CreateEntry(path);
        using var writer = new StreamWriter(entry.Open());
        writer.Write(text);
    }

    private static AppConfig.PluginsConfig CreateLocalMarketplaceConfig(string name, string directory) =>
        new()
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = name,
                    SourceType = "local",
                    Url = directory
                }
            ]
        };

    private static void WriteLocalMarketplace(string root, string marketplaceName, string pluginId, string content)
    {
        Directory.CreateDirectory(Path.Combine(root, ".craft", "plugins"));
        File.WriteAllText(Path.Combine(root, ".craft", "plugins", "marketplace.json"), $$"""
            {
              "name": "{{marketplaceName}}",
              "plugins": [
                {
                  "name": "{{pluginId}}",
                  "source": { "source": "local", "path": "./plugins/{{pluginId}}" },
                  "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
                  "category": "Testing"
                }
              ]
            }
            """);
        var pluginRoot = Path.Combine(root, "plugins", pluginId);
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{pluginId}}",
              "version": "1.0.0",
              "displayName": "{{content}}",
              "description": "Marketplace plugin fixture.",
              "interface": { "displayName": "{{content}}" }
            }
            """);
        File.WriteAllText(Path.Combine(pluginRoot, "content.txt"), content);
    }

    private static void WriteDotNetPlugin(
        string sourceRoot,
        string id,
        string version,
        string minHostVersion = "0.1.0")
    {
        var plugin = Path.Combine(sourceRoot, id);
        Directory.CreateDirectory(Path.Combine(plugin, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(plugin, "dotnet"));
        DotNetExtensionTestBundle.Compile(
            Path.Combine(plugin, "dotnet", $"{id}.dll"),
            """
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Plugins;

            namespace Fixture;
            public sealed class Extension : IDotCraftPlugin
            {
                public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken) =>
                    ValueTask.CompletedTask;
            }
            """,
            [typeof(IDotCraftPlugin).Assembly.Location],
            targetFramework: true);
        File.WriteAllText(Path.Combine(plugin, "dotnet", $"{id}.deps.json"), "{}");
        File.WriteAllText(Path.Combine(plugin, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{id}}",
              "version": "{{version}}",
              "displayName": "{{id}}",
              "description": "Managed .NET plugin fixture.",
              "dotnet": {
                "minHostVersion": "{{minHostVersion}}",
                "entryAssembly": "./dotnet/{{id}}.dll",
                "entryType": "Fixture.Extension"
              },
              "interface": { "displayName": "{{id}}" }
            }
            """);
    }

    private void WritePlugin(string id, string content)
    {
        var plugin = Path.Combine(Sources, id);
        Directory.CreateDirectory(Path.Combine(plugin, ".craft-plugin"));
        File.WriteAllText(Path.Combine(plugin, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{id}}",
              "version": "1.0.0",
              "displayName": "{{content}}",
              "description": "Managed plugin fixture.",
              "interface": { "displayName": "{{content}}" }
            }
            """);
        File.WriteAllText(Path.Combine(plugin, "content.txt"), content);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }
}
