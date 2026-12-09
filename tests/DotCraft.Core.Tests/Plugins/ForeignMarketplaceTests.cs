using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Plugins.Marketplaces;
using DotCraft.Utilities;
using Xunit;

namespace DotCraft.Core.Tests.Plugins;

public sealed class ForeignMarketplaceTests : IDisposable
{
    private const string RepositoryUrl = "https://example.test/sample-plugins.git";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "foreign-marketplace-" + Guid.NewGuid().ToString("N"));
    private string CraftHome => Path.Combine(_root, "home");
    private string Installed => Path.Combine(CraftHome, "plugins");

    [Fact]
    public async Task AgentsDocumentMarketplace_AddsListsInstallsAndRefreshes()
    {
        var source = Path.Combine(_root, "marketplace");
        WriteDocument(source, ".agents/plugins/marketplace.json", """
            {
              "name": "sample",
              "interface": { "displayName": "Sample" },
              "plugins": [
                {
                  "name": "sample",
                  "source": { "source": "local", "path": "./Plugins/sample" },
                  "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
                  "category": "Engineering"
                }
              ]
            }
            """);
        WriteFolderPlugin(Path.Combine(source, "Plugins", "sample"), "sample", "v1");
        var manager = NewManager();

        var added = await manager.AddAsync(new MarketplaceAddRequest(source), CancellationToken.None);
        var again = await manager.AddAsync(new MarketplaceAddRequest(source), CancellationToken.None);

        Assert.Equal("sample", added.Marketplace.Name);
        Assert.Equal("Sample", added.Marketplace.DisplayName);
        Assert.Equal(".agents/plugins/marketplace.json", added.Marketplace.MarketplacePath);
        Assert.True(again.AlreadyAdded);

        var plugins = ConfiguredPlugins();
        var listed = Assert.Single(new BuiltInPluginCatalog([], plugins, CraftHome).Discover().Plugins);
        Assert.Equal("sample@sample", listed.Key);
        Assert.True(listed.Installable);

        AssertNoErrors(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome).DeployPlugin("sample@sample"));
        Assert.Equal("v1", ReadSkill("sample"));

        WriteFolderPlugin(Path.Combine(source, "Plugins", "sample"), "sample", "v2");
        var refreshed = await manager.RefreshAsync("sample", CancellationToken.None, plugins);
        Assert.Empty(refreshed.Errors);

        var deployer = new BuiltInPluginDeployer(Installed, [], ConfiguredPlugins(), CraftHome);
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Equal(["sample@sample"], deployer.GetPendingUpdates(diagnostics, "sample"));
        Assert.True(deployer.RefreshPlugin("sample@sample", diagnostics).Updated);
        AssertNoErrors(diagnostics);
        Assert.Equal("v2", ReadSkill("sample"));
    }

    [Fact]
    public void ConfiguredRegistryWithoutPath_FindsDocumentByLookupOrder()
    {
        var source = Path.Combine(_root, "marketplace");
        WriteDocument(source, ".agents/plugins/marketplace.json", """
            { "name": "sample", "plugins": [ { "name": "sample", "source": "./plugins/sample" } ] }
            """);
        WriteFolderPlugin(Path.Combine(source, "plugins", "sample"), "sample", "v1");
        var plugins = new AppConfig.PluginsConfig
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries = [new AppConfig.PluginRegistryConfig { Name = "sample", SourceType = "local", Url = source }]
        };

        var listed = Assert.Single(new BuiltInPluginCatalog([], plugins, CraftHome).Discover().Plugins);

        Assert.Equal("sample@sample", listed.Key);
    }

    [Fact]
    public async Task RepositoryEntry_ListsWithoutFetchInstallsFromFetchAndRefreshesToNewCommit()
    {
        var repository = await CreateRepositoryAsync("plugins/x", "v1");
        var fetcher = new RedirectingFetcher(repository.Bare);
        WriteRemoteMarketplace("""{ "source": "git-subdir", "url": "URL", "path": "plugins/x" }""");
        var manager = NewManager();
        await manager.AddAsync(new MarketplaceAddRequest(Path.Combine(_root, "marketplace")), CancellationToken.None);
        var plugins = ConfiguredPlugins();

        var listed = Assert.Single(new BuiltInPluginCatalog([], plugins, CraftHome).Discover().Plugins);
        Assert.Equal("x@remote", listed.Key);
        Assert.Equal("Fetched plugin", listed.Manifest.Description);
        Assert.True(listed.Installable);
        Assert.Equal(0, fetcher.FetchCount);

        await InstallRemoteAsync(plugins, fetcher);
        Assert.Equal(1, fetcher.FetchCount);
        Assert.Equal("v1", ReadSkill("x"));

        await CommitAsync(repository, "v2");
        Assert.Empty((await manager.RefreshAsync("remote", CancellationToken.None, plugins)).Errors);
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Empty(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome).GetPendingUpdates(diagnostics, "remote"));
        Assert.Equal(1, fetcher.FetchCount);

        Assert.Equal(["x@remote"], await RefreshRemoteAsync(plugins, fetcher, diagnostics));
        AssertNoErrors(diagnostics);
        Assert.Equal("v2", ReadSkill("x"));
    }

    [Fact]
    public async Task UrlEntry_InstallsRepositoryRootAtPinnedCommit()
    {
        var repository = await CreateRepositoryAsync(string.Empty, "v1");
        var pinned = await HeadAsync(repository);
        await CommitAsync(repository, "v2");
        var fetcher = new RedirectingFetcher(repository.Bare);
        WriteRemoteMarketplace($$"""{ "source": "url", "url": "URL", "ref": "main", "sha": "{{pinned}}" }""");
        await NewManager().AddAsync(new MarketplaceAddRequest(Path.Combine(_root, "marketplace")), CancellationToken.None);
        var plugins = ConfiguredPlugins();

        await InstallRemoteAsync(plugins, fetcher);

        Assert.Equal("v1", ReadSkill("x"));
        Assert.False(Directory.Exists(Path.Combine(Installed, "x", ".git")));
        var diagnostics = new List<PluginDiagnostic>();
        Assert.Empty(await RefreshRemoteAsync(plugins, fetcher, diagnostics));
        AssertNoErrors(diagnostics);
    }

    [Fact]
    public async Task RepositoryMarketplaceRootEntry_InstallsWithoutVersionControlData()
    {
        var repository = await CreateRepositoryAsync(string.Empty, "v1", work => WriteDocument(work, ".claude-plugin/marketplace.json", """
            { "name": "rooted", "plugins": [ { "name": "x", "source": "./" } ] }
            """));
        var manager = NewManager(new RedirectingFetcher(repository.Bare));
        await manager.AddAsync(new MarketplaceAddRequest(RepositoryUrl), CancellationToken.None);
        var plugins = ConfiguredPlugins();

        AssertNoErrors(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome).DeployPlugin("x@rooted"));

        Assert.Equal("v1", ReadSkill("x"));
        Assert.False(Directory.Exists(Path.Combine(Installed, "x", ".git")));
        Assert.Empty((await manager.RefreshAsync("rooted", CancellationToken.None, plugins)).Errors);
        Assert.Empty(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome).GetPendingUpdates([], "rooted"));
    }

    [Fact]
    public async Task EntryWithoutManifest_InstallsEntryFieldsAsFolderManifest()
    {
        var source = Path.Combine(_root, "marketplace");
        WriteDocument(source, ".claude-plugin/marketplace.json", """
            {
              "name": "inline",
              "plugins": [
                {
                  "name": "notes",
                  "source": "./plugins/notes",
                  "description": "Inline plugin",
                  "version": "1.0.0",
                  "skills": ["./skills/"]
                }
              ]
            }
            """);
        WriteSkill(Path.Combine(source, "plugins", "notes"), "v1");
        await NewManager().AddAsync(new MarketplaceAddRequest(source), CancellationToken.None);
        var plugins = ConfiguredPlugins();

        var listed = Assert.Single(new BuiltInPluginCatalog([], plugins, CraftHome).Discover().Plugins);
        Assert.Equal("Inline plugin", listed.Manifest.Description);

        AssertNoErrors(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome).DeployPlugin("notes@inline"));

        var installedRoot = Path.Combine(Installed, "notes");
        var manifest = JsonNode.Parse(File.ReadAllText(Path.Combine(installedRoot, ".codex-plugin", "plugin.json")))!.AsObject();
        Assert.Equal("notes", manifest["name"]!.GetValue<string>());
        Assert.False(manifest.ContainsKey("source"));
        var installed = PluginManifestParser.Load(installedRoot).Manifest;
        Assert.NotNull(installed);
        Assert.Equal(PluginManifestFormat.Folder, installed.Format);
        Assert.Single(installed.SkillDirectories());
        Assert.False(File.Exists(Path.Combine(source, "plugins", "notes", ".codex-plugin", "plugin.json")));
    }

    [Fact]
    public async Task UnsupportedEntrySourceAndHiddenPolicy_SkipOnlyThoseEntries()
    {
        var source = Path.Combine(_root, "marketplace");
        WriteDocument(source, ".cursor-plugin/marketplace.json", """
            {
              "name": "mixed",
              "plugins": [
                { "name": "package", "source": { "source": "npm", "package": "sample-package" } },
                { "name": "hidden", "source": "./plugins/hidden", "policy": { "installation": "NOT_AVAILABLE" } },
                { "name": "shown", "source": "plugins/shown" },
                { "name": "default", "source": "./plugins/default", "policy": { "installation": "INSTALLED_BY_DEFAULT" } }
              ]
            }
            """);
        foreach (var id in new[] { "hidden", "shown", "default" })
            WriteFolderPlugin(Path.Combine(source, "plugins", id), id, "v1");
        await NewManager().AddAsync(new MarketplaceAddRequest(source), CancellationToken.None);

        var catalog = new BuiltInPluginCatalog([], ConfiguredPlugins(), CraftHome).Discover();

        Assert.Equal(["default", "shown"], catalog.Plugins.Select(plugin => plugin.Manifest.Id).Order().ToArray());
        Assert.All(catalog.Plugins, plugin => Assert.False(plugin.Installed));
        Assert.Contains(catalog.Diagnostics, diagnostic =>
            diagnostic.PluginId == "package" && diagnostic.Severity == PluginDiagnosticSeverity.Warning);
        AssertNoErrors(catalog.Diagnostics);
    }

    [Fact]
    public void DuplicateKeyInsideEntry_IsAParseError()
    {
        var source = Path.Combine(_root, "duplicate");
        WriteDocument(source, ".agents/plugins/marketplace.json", """
            { "name": "duplicate", "plugins": [{ "name": "a", "name": "b", "source": "./plugins/a" }] }
            """);

        Assert.Null(MarketplaceDocumentLoader.TryLoad(Path.Combine(source, ".agents", "plugins", "marketplace.json"), out var error));
        Assert.NotEmpty(error);
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("main", true)]
    [InlineData("fixture-release", false)]
    public async Task SyncDueGitAsync_RefetchesChangedRevisionsAndThrottlesRepeatedChecks(
        string? reference,
        bool revisionChanges)
    {
        var repository = await CreateRepositoryAsync(string.Empty, "v1", work =>
            WriteDocument(work, MarketplaceDocumentLoader.DefaultMarketplacePath, """
                { "name": "git-fixture", "plugins": [] }
                """));
        if (reference == "fixture-release")
        {
            await GitAsync(repository.Work, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                "-c", "tag.gpgSign=false", "tag", "-a", reference, "-m", "Fixture release"]);
            await GitAsync(repository.Work, ["push", "origin", $"refs/tags/{reference}"]);
        }

        var fetcher = new RedirectingFetcher(repository.Bare);
        var manager = NewManager(fetcher);
        await manager.AddAsync(new MarketplaceAddRequest(RepositoryUrl, reference), CancellationToken.None);
        if (revisionChanges)
        {
            await GitAsync(repository.Work, ["push", "origin", "HEAD:refs/heads/archive/" + reference]);
            await CommitAsync(repository, "v2");
        }

        var sync = await manager.SyncDueGitAsync(CancellationToken.None);

        Assert.NotNull(sync);
        Assert.Empty(sync.Errors);
        Assert.Equal(revisionChanges ? 1 : 0, sync.Marketplaces.Count);
        Assert.Equal(revisionChanges ? 2 : 1, fetcher.FetchCount);
        Assert.Equal(await HeadAsync(repository), Assert.Single(ConfiguredPlugins().PluginRegistries).LastRevision);

        Assert.Null(await NewManager(fetcher).SyncDueGitAsync(CancellationToken.None));
        Assert.Equal(1, fetcher.ResolveCount);
    }

    public void Dispose()
    {
        try
        {
            if (!Directory.Exists(_root))
                return;
            foreach (var file in Directory.GetFiles(_root, "*", SearchOption.AllDirectories))
                File.SetAttributes(file, FileAttributes.Normal);
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    private MarketplaceManager NewManager(IMarketplaceGitFetcher? fetcher = null) =>
        new(CraftHome, Path.Combine(CraftHome, "config.json"), fetcher ?? new RedirectingFetcher(string.Empty));

    private AppConfig.PluginsConfig ConfiguredPlugins() =>
        new()
        {
            DisableDefaultPluginRegistry = true,
            PluginRegistries = [.. PluginsConfigPersistence.ReadPluginRegistries(Path.Combine(CraftHome, "config.json"))]
        };

    private async Task InstallRemoteAsync(AppConfig.PluginsConfig plugins, IMarketplaceGitFetcher fetcher)
    {
        using var staging = await PluginEntryStaging.FetchForInstallAsync(
            [], plugins, CraftHome, "x@remote", CancellationToken.None, fetcher);
        AssertNoErrors(staging.Diagnostics);
        AssertNoErrors(new BuiltInPluginDeployer(Installed, [], plugins, CraftHome, entryStaging: staging)
            .DeployPlugin("x@remote"));
    }

    private async Task<IReadOnlyList<string>> RefreshRemoteAsync(
        AppConfig.PluginsConfig plugins,
        IMarketplaceGitFetcher fetcher,
        List<PluginDiagnostic> diagnostics)
    {
        using var staging = await PluginEntryStaging.FetchInstalledAsync(
            Installed, [], plugins, CraftHome, "remote", CancellationToken.None, fetcher);
        diagnostics.AddRange(staging.Diagnostics);
        var deployer = new BuiltInPluginDeployer(Installed, [], plugins, CraftHome, entryStaging: staging);
        var pending = deployer.GetPendingUpdates(diagnostics, "remote");
        foreach (var key in pending)
            Assert.True(deployer.RefreshPlugin(key, diagnostics).Updated);
        return pending;
    }

    private void WriteRemoteMarketplace(string entrySource) =>
        WriteDocument(Path.Combine(_root, "marketplace"), ".claude-plugin/marketplace.json", $$"""
            {
              "name": "remote",
              "plugins": [
                { "name": "x", "source": {{entrySource.Replace("URL", RepositoryUrl)}}, "description": "Fetched plugin" }
              ]
            }
            """);

    private string ReadSkill(string pluginId) =>
        File.ReadAllLines(Path.Combine(Installed, pluginId, "skills", "demo", "SKILL.md")).Last();

    private static void AssertNoErrors(IEnumerable<PluginDiagnostic> diagnostics) =>
        Assert.DoesNotContain(diagnostics, diagnostic => diagnostic.Severity == PluginDiagnosticSeverity.Error);

    private static void WriteDocument(string root, string relativePath, string content)
    {
        var path = Path.Combine(root, relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }

    private static void WriteFolderPlugin(string pluginRoot, string id, string content)
    {
        WriteDocument(pluginRoot, ".codex-plugin/plugin.json", $$"""
            {
              "name": "{{id}}",
              "version": "1.0.0",
              "skills": "./skills/",
              "interface": { "displayName": "Sample {{id}}" }
            }
            """);
        WriteSkill(pluginRoot, content);
    }

    private static void WriteSkill(string pluginRoot, string content) =>
        WriteDocument(pluginRoot, "skills/demo/SKILL.md", $"---\nname: demo\ndescription: Demo skill\n---\n{content}");

    private async Task<Repository> CreateRepositoryAsync(string pluginPath, string content, Action<string>? populate = null)
    {
        var repository = new Repository(Path.Combine(_root, "repository.git"), Path.Combine(_root, "work"), pluginPath);
        Directory.CreateDirectory(repository.Bare);
        Directory.CreateDirectory(repository.Work);
        await GitAsync(repository.Bare, ["init", "--bare", "--initial-branch=main"]);
        await GitAsync(repository.Work, ["init", "--initial-branch=main"]);
        await GitAsync(repository.Work, ["remote", "add", "origin", repository.Bare]);
        WriteFolderPlugin(Path.Combine(repository.Work, pluginPath), "x", content);
        populate?.Invoke(repository.Work);
        await CommitAndPushAsync(repository.Work, content);
        return repository;
    }

    private static async Task CommitAsync(Repository repository, string content)
    {
        WriteSkill(Path.Combine(repository.Work, repository.PluginPath), content);
        await CommitAndPushAsync(repository.Work, content);
    }

    private static async Task<string> HeadAsync(Repository repository) =>
        (await GitAsync(repository.Work, ["rev-parse", "HEAD"])).StdOut.Trim();

    private static async Task CommitAndPushAsync(string work, string message)
    {
        await GitAsync(work, ["add", "--force", "."]);
        await GitAsync(work, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
            "-c", "commit.gpgsign=false", "commit", "-m", message]);
        await GitAsync(work, ["push", "origin", "main"]);
    }

    private static async Task<GitProcessRunner.GitResult> GitAsync(string directory, IReadOnlyList<string> args)
    {
        var result = await GitProcessRunner.RunAsync(directory, args, TimeSpan.FromSeconds(30), CancellationToken.None);
        Assert.True(result.ExitCode == 0, result.StdErr);
        return result;
    }

    private sealed record Repository(string Bare, string Work, string PluginPath);

    private sealed class RedirectingFetcher(string repository) : IMarketplaceGitFetcher
    {
        public int FetchCount { get; private set; }

        public int ResolveCount { get; private set; }

        public Task<string?> FetchAsync(MarketplaceSource source, string destination, CancellationToken ct)
        {
            Assert.Equal(RepositoryUrl, source.Value);
            FetchCount++;
            return new MarketplaceGitFetcher().FetchAsync(source with { Value = repository }, destination, ct);
        }

        public Task<string?> ResolveRevisionAsync(MarketplaceSource source, CancellationToken ct)
        {
            ResolveCount++;
            return new MarketplaceGitFetcher().ResolveRevisionAsync(source with { Value = repository }, ct);
        }
    }
}
