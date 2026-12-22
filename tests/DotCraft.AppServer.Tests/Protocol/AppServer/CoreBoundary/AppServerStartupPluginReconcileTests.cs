using System.IO.Compression;
using System.Net;
using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Lsp;
using DotCraft.Plugins;
using DotCraft.Skills;
using DotCraft.Workspaces;
using Contract = DotCraft.Protocol.AppServer;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class AppServerStartupPluginReconcileTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"plugin_startup_reconcile_{Guid.NewGuid():N}");
    private string Sources => Path.Combine(_root, "sources");
    private string UserData => Path.Combine(_root, "user");
    private string Installed => Path.Combine(UserData, "plugins");
    private string WorkspaceCraftPath => Path.Combine(_root, "workspace", ".craft");

    [Fact]
    public async Task RunStartupSync_UpdatesInstalledBuiltInPlugins_PreservesDisabled_SkipsUninstalledAndUserOwned()
    {
        WriteBuiltInPlugin("active", "old");
        WriteBuiltInPlugin("disabled-demo", "old");
        WriteBuiltInPlugin("uninstalled", "old");
        WriteBuiltInPlugin("user-owned", "bundled-old");

        var pluginsConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            DisabledPlugins = ["disabled-demo"]
        };
        new BuiltInPluginDeployer(Installed, [Sources], pluginsConfig, UserData)
            .DeployPlugins(["active@dotcraft-bundled", "disabled-demo@dotcraft-bundled"]);
        WriteUserOwnedPlugin("user-owned", "custom-user-content");

        WriteBuiltInPlugin("active", "new");
        WriteBuiltInPlugin("disabled-demo", "new");
        WriteBuiltInPlugin("uninstalled", "new");
        WriteBuiltInPlugin("user-owned", "bundled-new");

        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState);
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, [Sources]);
        var syncService = new PluginRegistrySyncService(UserData, handler: new StubHandler(HttpStatusCode.NotFound));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        var notification = Assert.Single(notifications);
        Assert.True(notification.SnapshotRevision.Value > 0);
        Assert.Equal(["active", "disabled-demo"], notification.PluginIds.Value);
        Assert.Equal("new", File.ReadAllText(Path.Combine(Installed, "active", "content.txt")));
        Assert.Equal("new", File.ReadAllText(Path.Combine(Installed, "disabled-demo", "content.txt")));
        Assert.False(Directory.Exists(Path.Combine(Installed, "uninstalled")));
        Assert.Equal("custom-user-content", File.ReadAllText(Path.Combine(Installed, "user-owned", "content.txt")));
        Assert.True(File.Exists(Path.Combine(UserData, "imports", "revision.json")));

        using var list = await ListPluginsAsync(harness);
        var active = FindPlugin(list, "active");
        Assert.Equal("new", active.GetProperty("displayName").GetString());
        Assert.True(active.GetProperty("enabled").GetBoolean());

        var disabled = FindPlugin(list, "disabled-demo");
        Assert.Equal("new", disabled.GetProperty("displayName").GetString());
        Assert.False(disabled.GetProperty("enabled").GetBoolean());

        var uninstalled = FindPlugin(list, "uninstalled");
        Assert.False(uninstalled.GetProperty("installed").GetBoolean());

        var userOwned = FindInstalledPlugin(list, "user-owned");
        Assert.Equal("custom-user-content", userOwned.GetProperty("displayName").GetString());
        Assert.True(userOwned.GetProperty("installed").GetBoolean());

        notifications.Clear();
        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);
        Assert.Empty(notifications);
    }

    [Fact]
    public async Task RunStartupSync_PartialFailureKeepsBlockedPluginAndUpdatesHealthyPlugin()
    {
        WriteBuiltInPlugin("blocked", "old");
        WriteBuiltInPlugin("working", "old");
        var pluginsConfig = new AppConfig.PluginsConfig { DisableDefaultPluginRegistry = true };
        new BuiltInPluginDeployer(Installed, [Sources], pluginsConfig, UserData).Deploy();

        WriteBuiltInPlugin("blocked", "new");
        WriteBuiltInPlugin("working", "new");

        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState);
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, [Sources]);
        var syncService = new PluginRegistrySyncService(UserData, handler: new StubHandler(HttpStatusCode.NotFound));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        using var occupied = File.Open(
            Path.Combine(OperatingSystem.IsWindows() ? Installed : Sources, "blocked", "content.txt"),
            FileMode.Open, FileAccess.Read, OperatingSystem.IsWindows() ? FileShare.Read : FileShare.None);

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        var notification = Assert.Single(notifications);
        Assert.Equal(["working"], notification.PluginIds.Value);
        Assert.Equal("old", File.ReadAllText(Path.Combine(Installed, "blocked", "content.txt")));
        Assert.Equal("new", File.ReadAllText(Path.Combine(Installed, "working", "content.txt")));
    }

    [Fact]
    public async Task RunStartupSync_WhenAnotherWorkspaceCannotStopPlugin_KeepsItAndUpdatesOthers()
    {
        WriteBuiltInPlugin("blocked", "old");
        WriteBuiltInPlugin("working", "old");
        var pluginsConfig = new AppConfig.PluginsConfig { DisableDefaultPluginRegistry = true };
        new BuiltInPluginDeployer(Installed, [Sources], pluginsConfig, UserData).Deploy();
        WriteBuiltInPlugin("blocked", "new");
        WriteBuiltInPlugin("working", "new");
        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState);
        using (await harness.InitializeAsync()) { }
        var released = new List<string>();
        var refresher = CreateRefresher(harness, managementState, [Sources], quiescePeers: (id, root, _) =>
        {
            Assert.Equal(Path.Combine(Installed, id), root);
            return id == "blocked"
                ? throw new IOException("The workspace did not confirm releasing the plugin.")
                : Task.FromResult<IAsyncDisposable>(new PeerLease(() =>
                    released.Add(File.ReadAllText(Path.Combine(root, "content.txt")))));
        });

        var result = await refresher.RefreshManagedPluginsLockedAsync(
            UserData, null, "test", notifyWhenUnchanged: false, requireSourceIdentity: true, CancellationToken.None);

        Assert.Equal(["working"], result.UpdatedPluginIds);
        Assert.Equal("PluginContributionQuiesceFailed", Assert.Single(result.Errors).Code);
        Assert.Equal("old", File.ReadAllText(Path.Combine(Installed, "blocked", "content.txt")));
        Assert.Equal(["new"], released);
    }

    [Fact]
    public async Task RunStartupSync_WhenArchiveRegistryActivatesNewSnapshot_UpdatesInstalledPluginAndBroadcasts()
    {
        const string registryUrl = "https://registry.test/official.zip";
        const string marketplaceName = "official-test";
        const string marketplacePath = ".craft/plugins/marketplace.json";

        var pluginsConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = marketplaceName,
                    SourceType = "archive",
                    Url = registryUrl,
                    MarketplacePath = marketplacePath
                }
            ]
        };

        var cache = new PluginRegistryArchiveCache(UserData);
        cache.Activate(registryUrl, marketplacePath, CreateRegistryArchive(marketplaceName, "registry-demo", "old"));
        new BuiltInPluginDeployer(Installed, [], pluginsConfig, UserData)
            .DeployPlugin($"registry-demo@{marketplaceName}");
        Assert.Equal("old", File.ReadAllText(Path.Combine(Installed, "registry-demo", "content.txt")));

        cache.Invalidate(registryUrl, marketplacePath);

        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState, includeBundledRoots: false);
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, []);
        var syncService = new PluginRegistrySyncService(
            UserData,
            handler: new StubHandler(HttpStatusCode.OK, CreateRegistryArchive(marketplaceName, "registry-demo", "new")));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        var notification = Assert.Single(notifications);
        Assert.Equal(["registry-demo"], notification.PluginIds.Value);
        Assert.Equal("new", File.ReadAllText(Path.Combine(Installed, "registry-demo", "content.txt")));
    }

    [Fact]
    public async Task RunStartupSync_WhenArchiveRegistryActivatesWithoutInstalledUpdates_BroadcastsCatalogReload()
    {
        const string registryUrl = "https://registry.test/catalog-only.zip";
        const string marketplaceName = "catalog-only";
        const string marketplacePath = ".craft/plugins/marketplace.json";

        var pluginsConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = marketplaceName,
                    SourceType = "archive",
                    Url = registryUrl,
                    MarketplacePath = marketplacePath
                }
            ]
        };

        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState, includeBundledRoots: false);
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, []);
        var syncService = new PluginRegistrySyncService(
            UserData,
            handler: new StubHandler(HttpStatusCode.OK, CreateRegistryArchive(marketplaceName, "catalog-demo", "v1")));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        var notification = Assert.Single(notifications);
        Assert.NotNull(notification.PluginIds.Value);
        Assert.Empty(notification.PluginIds.Value);
        Assert.False(Directory.Exists(Path.Combine(Installed, "catalog-demo")));
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task RunStartupSync_AdoptsDotNetUpdateBeforeCarryingTrust(bool loadedInRuntime, bool cancelDuringRestore)
    {
        const string id = "dotnet-demo";
        WriteBuiltInDotNetPlugin(id, "1.0.0");
        var pluginsConfig = new AppConfig.PluginsConfig { DisableDefaultPluginRegistry = true };
        new BuiltInPluginDeployer(Installed, [Sources], pluginsConfig, UserData).DeployPlugin("dotnet-demo@dotcraft-bundled");
        var installedRoot = Path.Combine(Installed, id);
        var trust = new DotNetExtensionTrustConfigStore(
            DotNetExtensionTrustConfigStore.PathForConfig(Path.Combine(UserData, "config.json")));
        trust.SetTrusted(id, DotNetExtensionFingerprint.Compute(installedRoot), isTrusted: true);

        WriteBuiltInDotNetPlugin(id, "2.0.0");
        var updatedFingerprint = DotNetExtensionFingerprint.Compute(Path.Combine(Sources, id));
        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(pluginsConfig, managementState);
        using (await harness.InitializeAsync()) { }
        var runtime = new RecordingRuntimeCoordinator(
            loadedInRuntime ? id : null,
            installedRoot,
            () => Assert.DoesNotContain(updatedFingerprint, trust.Read()[id]));
        using var shutdown = new CancellationTokenSource();
        await using var lsp = cancelDuringRestore
            ? new CancelOnUpdateLspManager(WorkspaceCraftPath, installedRoot, shutdown)
            : null;
        var refresher = CreateRefresher(harness, managementState, [Sources], runtime, lsp);
        var syncService = new PluginRegistrySyncService(UserData, handler: new StubHandler(HttpStatusCode.NotFound));

        await refresher.RunStartupSyncAsync(UserData, syncService, _ => { }, shutdown.Token);

        Assert.Equal(cancelDuringRestore, shutdown.IsCancellationRequested);
        Assert.Equal(
            loadedInRuntime ? ["quiesce:1.0.0", "reconcile:2.0.0"] : ["reconcile:2.0.0"],
            runtime.Calls);
        Assert.Contains(updatedFingerprint, trust.Read()[id]);
    }

    [Fact]
    public async Task RunStartupSync_PreservesWorkspaceEmptyRegistriesAndExpandedEnvUrls()
    {
        var globalMarketplaceRoot = Path.Combine(_root, "global-mp");
        WriteLocalMarketplace(globalMarketplaceRoot, "global-mp", "global-demo", "v1");
        var globalConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = "global-mp",
                    SourceType = "local",
                    Url = globalMarketplaceRoot
                }
            ]
        };
        new BuiltInPluginDeployer(Installed, [], globalConfig, UserData).DeployPlugin("global-demo@global-mp");
        WriteLocalMarketplace(globalMarketplaceRoot, "global-mp", "global-demo", "v2");

        var excludedConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries = []
        };
        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(excludedConfig, managementState, includeBundledRoots: false);
        File.WriteAllText(
            Path.Combine(UserData, "config.json"),
            JsonSerializer.Serialize(new { Plugins = new { globalConfig.PluginRegistries } }));
        File.WriteAllText(
            Path.Combine(WorkspaceCraftPath, "config.json"),
            """{"Plugins":{"PluginRegistries":[]}}""");
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, []);
        var syncService = new PluginRegistrySyncService(UserData, handler: new StubHandler(HttpStatusCode.NotFound));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        Assert.Empty(notifications);
        Assert.Equal("v1", File.ReadAllText(Path.Combine(Installed, "global-demo", "content.txt")));

        const string expandedUrl = "https://registry.test/expanded.zip";
        const string marketplacePath = ".craft/plugins/marketplace.json";
        var expandedConfig = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig
                {
                    Name = "env-mp",
                    SourceType = "archive",
                    Url = expandedUrl,
                    MarketplacePath = marketplacePath
                }
            ]
        };
        var cache = new PluginRegistryArchiveCache(UserData);
        cache.Activate(expandedUrl, marketplacePath, CreateRegistryArchive("env-mp", "env-demo", "old"));
        new BuiltInPluginDeployer(Installed, [], expandedConfig, UserData).DeployPlugin("env-demo@env-mp");
        cache.Invalidate(expandedUrl, marketplacePath);

        File.WriteAllText(
            Path.Combine(WorkspaceCraftPath, "config.json"),
            """{"Plugins":{"PluginRegistries":[{"Name":"env-mp","SourceType":"archive","Url":"${REGISTRY_URL}"}]}}""");
        harness.Monitor.Current.Plugins = expandedConfig;

        var expandedSyncService = new PluginRegistrySyncService(
            UserData,
            handler: new StubHandler(HttpStatusCode.OK, CreateRegistryArchive("env-mp", "env-demo", "new")));
        await refresher.RunStartupSyncAsync(UserData, expandedSyncService, notifications.Add, CancellationToken.None);

        var notification = Assert.Single(notifications);
        Assert.Equal(["env-demo"], notification.PluginIds.Value);
        Assert.Equal("new", File.ReadAllText(Path.Combine(Installed, "env-demo", "content.txt")));
    }

    [Fact]
    public async Task RunStartupSync_SkipsMarketplacePluginWhenActiveSourceDiffersFromInstalledSource()
    {
        var marketplaceA = Path.Combine(_root, "mp-a");
        var marketplaceB = Path.Combine(_root, "mp-b");
        WriteLocalMarketplace(marketplaceA, "team-mp", "shared-demo", "from-a");
        WriteLocalMarketplace(marketplaceB, "team-mp", "shared-demo", "from-b");

        var configA = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig { Name = "team-mp", SourceType = "local", Url = marketplaceA }
            ]
        };
        new BuiltInPluginDeployer(Installed, [], configA, UserData).DeployPlugin("shared-demo@team-mp");

        var configB = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries =
            [
                new AppConfig.PluginRegistryConfig { Name = "team-mp", SourceType = "local", Url = marketplaceB }
            ]
        };
        var managementState = new AppServerPluginManagementState();
        using var harness = CreateHarness(configB, managementState, includeBundledRoots: false);
        using (await harness.InitializeAsync()) { }

        var refresher = CreateRefresher(harness, managementState, []);
        var syncService = new PluginRegistrySyncService(UserData, handler: new StubHandler(HttpStatusCode.NotFound));
        var notifications = new List<Contract.PluginSnapshotUpdatedNotification>();

        await refresher.RunStartupSyncAsync(UserData, syncService, notifications.Add, CancellationToken.None);

        Assert.Empty(notifications);
        Assert.Equal("from-a", File.ReadAllText(Path.Combine(Installed, "shared-demo", "content.txt")));
    }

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
        WritePlugin(Path.Combine(root, "plugins", pluginId), pluginId, content);
    }

    private AppServerTestHarness CreateHarness(
        AppConfig.PluginsConfig pluginsConfig,
        AppServerPluginManagementState managementState,
        bool includeBundledRoots = true)
    {
        Directory.CreateDirectory(WorkspaceCraftPath);
        Directory.CreateDirectory(UserData);
        File.WriteAllText(
            Path.Combine(UserData, "config.json"),
            JsonSerializer.Serialize(new { Plugins = new { pluginsConfig.PluginRegistries } }));
        File.WriteAllText(
            Path.Combine(WorkspaceCraftPath, "config.json"),
            JsonSerializer.Serialize(new { Plugins = new { pluginsConfig.DisabledPlugins } }));

        var config = new AppConfig
        {
            GlobalConfigPath = Path.Combine(UserData, "config.json"),
            Plugins = pluginsConfig
        };
        return new AppServerTestHarness(
            workspaceCraftPath: WorkspaceCraftPath,
            skillsLoader: new SkillsLoader(WorkspaceCraftPath),
            appConfigMonitor: new AppConfigMonitor(config),
            builtInPluginSourceRoots: includeBundledRoots ? [Sources] : [],
            pluginManagementState: managementState);
    }

    private AppServerManagedPluginRefresher CreateRefresher(
        AppServerTestHarness harness,
        AppServerPluginManagementState managementState,
        IReadOnlyList<string> builtInRoots,
        IDotNetExtensionRuntimeCoordinator? dotnetRuntime = null,
        LspServerManager? lsp = null,
        Func<string, string, CancellationToken, Task<IAsyncDisposable>>? quiescePeers = null)
    {
        var workspaceConfig = new WorkspaceConfigEditor(harness.Monitor, WorkspaceCraftPath);
        var hostWorkspacePath = Path.GetDirectoryName(WorkspaceCraftPath)!;
        var mcpConfig = new AppServerMcpConfigService(harness.Monitor, null, hostWorkspacePath, WorkspaceCraftPath, null);
        var runtimeConfig = new AppServerRuntimeConfigRefresher(harness.Service, harness.Monitor, WorkspaceCraftPath, workspaceConfig);
        return new AppServerManagedPluginRefresher(
            new SkillsLoader(WorkspaceCraftPath),
            harness.Monitor,
            WorkspaceCraftPath,
            hostWorkspacePath,
            builtInRoots,
            mcpConfig,
            lspServerManager: lsp,
            contextPageManager: null,
            workspaceConfig,
            runtimeConfig,
            hookRunner: null,
            managementState,
            logger: null,
            new PluginInstallationManager(
                DotCraftPaths.Create(hostWorkspacePath, WorkspaceCraftPath, UserData),
                harness.Monitor,
                harness.Service,
                lsp: lsp,
                dotnet: dotnetRuntime,
                builtInPluginSourceRoots: builtInRoots),
            quiescePeers);
    }

    private static async Task<JsonDocument> ListPluginsAsync(AppServerTestHarness harness)
    {
        await harness.ExecuteRequestAsync(harness.BuildRequest(
            Contract.AppServerMethodNames.PluginList,
            new { includeDisabled = true }));
        var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        return response;
    }

    private static JsonElement FindPlugin(JsonDocument list, string id) =>
        list.RootElement.GetProperty("result").GetProperty("plugins").EnumerateArray()
            .First(plugin => string.Equals(plugin.GetProperty("id").GetString(), id, StringComparison.Ordinal));

    private static JsonElement FindInstalledPlugin(JsonDocument list, string id) =>
        list.RootElement.GetProperty("result").GetProperty("plugins").EnumerateArray()
            .Single(plugin => string.Equals(plugin.GetProperty("id").GetString(), id, StringComparison.Ordinal)
                && plugin.GetProperty("installed").GetBoolean());

    private void WriteBuiltInPlugin(string id, string content) =>
        WritePlugin(Path.Combine(Sources, id), id, content);

    private void WriteBuiltInDotNetPlugin(string id, string version)
    {
        var pluginRoot = Path.Combine(Sources, id);
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "dotnet"));
        File.Copy(typeof(UpdatePluginFixture).Assembly.Location, Path.Combine(pluginRoot, "dotnet", $"{id}.dll"), overwrite: true);
        File.WriteAllText(Path.Combine(pluginRoot, "dotnet", $"{id}.deps.json"), "{}");
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{id}}",
              "version": "{{version}}",
              "displayName": "{{id}}",
              "dotnet": {
                "minHostVersion": "0.1.0",
                "entryAssembly": "./dotnet/{{id}}.dll",
                "entryType": "{{typeof(UpdatePluginFixture).FullName}}"
              },
              "interface": { "displayName": "{{id}}" }
            }
            """);
    }

    public sealed class UpdatePluginFixture : IDotCraftPlugin
    {
        public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken) =>
            ValueTask.CompletedTask;
    }

    private sealed class PeerLease(Action release) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            release();
            return ValueTask.CompletedTask;
        }
    }

    private sealed class CancelOnUpdateLspManager(string workspaceCraftPath, string installedRoot, CancellationTokenSource shutdown)
        : LspServerManager(new AppConfig(), DotCraftPaths.Create(Path.GetDirectoryName(workspaceCraftPath)!, workspaceCraftPath))
    {
        public override Task InitializeAsync(CancellationToken cancellationToken = default)
        {
            if (PluginManifestParser.Load(installedRoot).Manifest?.Version == "2.0.0")
                shutdown.Cancel();
            cancellationToken.ThrowIfCancellationRequested();
            return Task.CompletedTask;
        }
    }

    private sealed class RecordingRuntimeCoordinator(string? loadedPluginId, string installedRoot, Action beforeReconcile)
        : IDotNetExtensionRuntimeCoordinator
    {
        public List<string> Calls { get; } = [];

        public PluginRuntimeSnapshot Snapshot { get; } = new(
            1,
            loadedPluginId == null
                ? []
                : [new DotNetExtensionRuntimeInfo(loadedPluginId, "1.0.0", DotNetExtensionRuntimeState.Active, "g1", [])],
            []);

        public event EventHandler<PluginRuntimeSnapshotChangedEventArgs>? SnapshotChanged
        {
            add { }
            remove { }
        }

        public Task SetEnabledAsync(string pluginId, bool enabled, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;

        public Task<PluginRuntimeMutationResult> QuiesceForMutationAsync(
            string pluginId,
            CancellationToken cancellationToken = default,
            CancellationToken cleanupWaitCancellation = default) =>
            Record("quiesce", pluginId);

        public Task<PluginRuntimeMutationResult> ReconcileAfterMutationAsync(
            string pluginId,
            CancellationToken cancellationToken = default)
        {
            beforeReconcile();
            return Record("reconcile", pluginId);
        }

        public Task<PluginRuntimeMutationResult> TrustAsync(string pluginId, CancellationToken cancellationToken = default) =>
            Record("trust", pluginId);

        public Task<PluginRuntimeMutationResult> RevokeTrustAsync(string pluginId, CancellationToken cancellationToken = default) =>
            Record("revoke", pluginId);

        private Task<PluginRuntimeMutationResult> Record(string action, string pluginId)
        {
            Calls.Add($"{action}:{PluginManifestParser.Load(installedRoot).Manifest?.Version}");
            return Task.FromResult(new PluginRuntimeMutationResult(PluginRuntimeMutationOutcome.Applied, [pluginId], []));
        }
    }

    private void WriteUserOwnedPlugin(string id, string content) =>
        WritePlugin(Path.Combine(Installed, id), id, content);

    private static void WritePlugin(string pluginRoot, string id, string content)
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), $$"""
            {
              "schemaVersion": 1,
              "id": "{{id}}",
              "version": "1.0.0",
              "displayName": "{{content}}",
              "description": "Managed plugin fixture.",
              "interface": { "displayName": "{{content}}" }
            }
            """);
        File.WriteAllText(Path.Combine(pluginRoot, "content.txt"), content);
    }

    private static byte[] CreateRegistryArchive(string marketplaceName, string pluginId, string content)
    {
        using var stream = new MemoryStream();
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            WriteZipEntry(archive, $"repo/.craft/plugins/marketplace.json", $$"""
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

    private sealed class StubHandler(HttpStatusCode statusCode, byte[]? body = null) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var response = new HttpResponseMessage(statusCode);
            if (body != null)
                response.Content = new ByteArrayContent(body);
            return Task.FromResult(response);
        }
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
                Directory.Delete(_root, recursive: true);
        }
        catch
        {
        }
    }
}
