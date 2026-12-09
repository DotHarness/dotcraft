using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Plugins.Marketplaces;
using DotCraft.Protocol.AppServer;

namespace DotCraft.SessionImport.Tests;

public sealed class SetupImportPluginTests : IDisposable
{
    private readonly TempDirectory _temp = new();
    private readonly string _home;
    private readonly string _workspace;
    private readonly string _user;
    private readonly string _data;
    private readonly string _market;
    private readonly Dictionary<string, string> _roots;

    public SetupImportPluginTests()
    {
        _home = _temp.CreateDirectory("home");
        _workspace = _temp.CreateDirectory("repo");
        _user = _temp.CreateDirectory("home", ".craft");
        _data = _temp.CreateDirectory("repo", ".craft");
        _market = _temp.Combine("team-market");
        _roots = new() { ["claude-code"] = Path.Combine(_home, ".claude"), ["codex"] = Path.Combine(_home, ".codex"), ["cursor"] = Path.Combine(_home, ".cursor") };
    }

    public void Dispose() => _temp.Dispose();

    [Fact]
    public async Task LocalMarketplacePluginsInstallAsManagedAndFollowRefresh()
    {
        WriteMarketplace(_market, ".agents/plugins/marketplace.json", ".codex-plugin", "review", "lint");
        Write(_market, "plugins/review/skills/review/SKILL.md", Skill("review", "Review with Codex."));
        Write(_roots["codex"], "config.toml", $"""
            [marketplaces.team]
            source_type = "local"
            source = '{_market}'

            [plugins."review@team"]
            enabled = true

            [plugins."lint@team"]
            enabled = true
            """);
        var service = Service();
        var detected = await Candidates(service, "codex");
        Assert.Equal(2, detected.Length);
        Assert.All(detected, item => Assert.Equal("new", item.State));

        var completed = await Run(service, "codex", detected);

        Assert.All(completed.Outcomes, outcome => Assert.Equal("imported", outcome.Status));
        var registry = Assert.Single(PluginsConfigPersistence.ReadPluginRegistries(UserConfig));
        Assert.Equal("team", registry.Name);
        Assert.Equal(Path.GetFullPath(_market), registry.Url);
        AssertManagedInstall("review", "Review with Codex.");
        AssertManagedInstall("lint", "lint as published.");
        Assert.All(await Candidates(service, "codex"), item => Assert.Equal("current", item.State));

        Write(_market, "plugins/review/skills/review/SKILL.md", Skill("review", "Review after an update."));
        await new MarketplaceManager(_user, UserConfig).RefreshAsync("team", CancellationToken.None);
        var plugins = new AppConfig.PluginsConfig { PluginRegistries = [.. PluginsConfigPersistence.ReadPluginRegistries(UserConfig)] };
        var deployer = new BuiltInPluginDeployer(Path.Combine(_user, "plugins"), [], plugins, _user);
        var diagnostics = new List<DotCraft.Plugins.PluginDiagnostic>();
        var pending = Assert.Single(deployer.GetPendingUpdates(diagnostics, "team"));
        Assert.True(deployer.RefreshPlugin(pending, diagnostics).Updated);
        Assert.EndsWith("Review after an update.", File.ReadAllText(InstalledSkill("review")));
    }

    [Fact]
    public async Task UnaddableMarketplacesAreUnavailableWithTheirReason()
    {
        Write(_roots["codex"], "config.toml", $"""
            [marketplaces.gone]
            source_type = "local"
            source = '{_temp.Combine("deleted-market")}'

            [marketplaces.archive]
            source_type = "archive"
            source = "https://example.invalid/market.zip"

            [plugins."curated@openai-curated"]
            enabled = true

            [plugins."bundled@openai-bundled"]
            enabled = true

            [plugins."lost@gone"]
            enabled = true

            [plugins."unknown@nowhere"]
            enabled = true

            [plugins."packed@archive"]
            enabled = true
            """);
        var service = Service();
        var detected = await Candidates(service, "codex");

        Assert.All(detected, item => Assert.Equal("unsupported", item.State));
        Assert.Equal("import_plugin_source_managed", Reason(detected, "curated@openai-curated"));
        Assert.Equal("import_plugin_source_managed", Reason(detected, "bundled@openai-bundled"));
        Assert.Equal("import_plugin_source_missing", Reason(detected, "lost@gone"));
        Assert.Equal("import_plugin_source_missing", Reason(detected, "unknown@nowhere"));
        Assert.Equal("import_plugin_source_unsupported", Reason(detected, "packed@archive"));

        var completed = await Run(service, "codex", detected);
        Assert.All(completed.Outcomes, outcome => Assert.Equal("unsupported", outcome.Status));
        Assert.Empty(PluginsConfigPersistence.ReadPluginRegistries(UserConfig));
        Assert.False(Directory.Exists(Path.Combine(_user, "plugins")));
    }

    [Fact]
    public async Task DirectoryMarketplaceFromKnownMarketplacesInstallsTheSameWay()
    {
        WriteMarketplace(_market, ".claude-plugin/marketplace.json", ".claude-plugin", "review");
        Write(_roots["claude-code"], "settings.json", "{\"enabledPlugins\":{\"review@team\":true,\"off@team\":false}}");
        Write(_roots["claude-code"], "plugins/known_marketplaces.json",
            $"{{\"team\":{{\"source\":{{\"source\":\"directory\",\"path\":{System.Text.Json.JsonSerializer.Serialize(_market)}}}}}}}");
        var service = Service();
        var completed = await Run(service, "claude-code", await Candidates(service, "claude-code"));

        Assert.Equal("imported", Assert.Single(completed.Outcomes).Status);
        Assert.Equal(Path.GetFullPath(_market), Assert.Single(PluginsConfigPersistence.ReadPluginRegistries(UserConfig)).Url);
        AssertManagedInstall("review", "review as published.");
    }

    [Fact]
    public async Task CachedPluginsImportByAddingTheirMarketplaceDirectory()
    {
        var market = Path.Combine(_roots["cursor"], "plugins", "marketplaces", "team");
        WriteMarketplace(market, ".cursor-plugin/marketplace.json", ".cursor-plugin", "review", "uncached");
        Write(_roots["cursor"], "plugins/cache/team/review/1.0.0/marker.txt", "cached");
        var service = Service();
        var detected = Assert.Single(await Candidates(service, "cursor"));
        Assert.Equal("review@team", detected.Title);

        var completed = await Run(service, "cursor", [detected]);

        Assert.Equal("imported", Assert.Single(completed.Outcomes).Status);
        Assert.Equal(Path.GetFullPath(market), Assert.Single(PluginsConfigPersistence.ReadPluginRegistries(UserConfig)).Url);
        AssertManagedInstall("review", "review as published.");
        Assert.False(Directory.Exists(Path.Combine(_user, "plugins", "uncached")));
    }

    [Fact]
    public async Task PluginWithoutSupportedContributionCannotBeImported()
    {
        Write(_market, ".agents/plugins/marketplace.json",
            "{\"name\":\"team\",\"plugins\":[{\"name\":\"commands-only\",\"source\":{\"source\":\"local\",\"path\":\"./plugins/commands-only\"}}]}");
        Write(_market, "plugins/commands-only/.codex-plugin/plugin.json", "{\"name\":\"commands-only\",\"commands\":\"./commands\"}");
        Write(_market, "plugins/commands-only/commands/run.md", "Run.");
        Write(_roots["codex"], "config.toml", $"""
            [marketplaces.team]
            source_type = "local"
            source = '{_market}'

            [plugins."commands-only@team"]
            enabled = true
            """);
        var service = Service();
        var completed = await Run(service, "codex", await Candidates(service, "codex"));

        var outcome = Assert.Single(completed.Outcomes);
        Assert.Equal("unsupported", outcome.Status);
        Assert.Equal("import_plugin_no_supported_content", outcome.ErrorCode.Value);
        Assert.False(Directory.Exists(Path.Combine(_user, "plugins", "commands-only")));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RepositoryMarketplacesFetchOnlyDuringImport(bool fail)
    {
        Write(_roots["claude-code"], "settings.json", "{\"enabledPlugins\":{\"review@team\":true}}");
        Write(_roots["claude-code"], "plugins/known_marketplaces.json",
            "{\"team\":{\"source\":{\"source\":\"github\",\"repo\":\"example/plugins\",\"ref\":\"stable\"}}}");
        var fetcher = new FixtureFetcher(fail, destination => WriteMarketplace(destination, ".claude-plugin/marketplace.json", ".claude-plugin", "review"));
        var service = Service(fetcher);
        var candidate = Assert.Single(await Candidates(service, "claude-code"));
        Assert.Equal(0, fetcher.Calls);

        var outcome = Assert.Single((await Run(service, "claude-code", [candidate])).Outcomes);

        Assert.Equal(fail ? "failed" : "imported", outcome.Status);
        Assert.Equal(1, fetcher.Calls);
        Assert.Equal("https://github.com/example/plugins.git", fetcher.Source!.Value);
        Assert.Equal("stable", fetcher.Source.Ref);
        if (fail) Assert.False(Directory.Exists(Path.Combine(_user, "plugins", "review")));
        else AssertManagedInstall("review", "review as published.");
    }

    private string UserConfig => Path.Combine(_user, "config.json");

    private string InstalledSkill(string name) => Path.Combine(_user, "plugins", name, "skills", name, "SKILL.md");

    private void AssertManagedInstall(string name, string body)
    {
        var root = Path.Combine(_user, "plugins", name);
        Assert.True(BuiltInPluginDeployer.IsManagedBuiltInPluginRoot(root));
        Assert.Equal(name, PluginManifestParser.Load(root).Manifest?.Id);
        Assert.False(File.Exists(Path.Combine(root, ".craft-plugin", "plugin.json")));
        Assert.EndsWith(body, File.ReadAllText(InstalledSkill(name)));
    }

    private static string? Reason(IEnumerable<ImportCandidate> candidates, string title) =>
        candidates.Single(item => item.Title == title).Reason;

    private SessionImportService Service(IMarketplaceGitFetcher? fetcher = null)
    {
        var service = new SessionImportService(new(_workspace, _data, new()),
            new(UserConfig, Path.Combine(_data, "config.json")),
            _roots.Keys.Select(source => new FakeImportSource(source)), setup: new(new(_workspace, _data, _user, _home, _roots), fetcher));
        service.SetSessionService(new FakeSessionService());
        return service;
    }

    private static async Task<ImportCandidate[]> Candidates(SessionImportService service, string source) =>
        (await service.DetectAsync([source])).Single().Items.Where(item => item.Category == "plugins").ToArray();

    private static async Task<ImportCompletedNotification> Run(SessionImportService service, string source, IReadOnlyList<ImportCandidate> items)
    {
        var completion = new TaskCompletionSource<ImportCompletedNotification>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Complete(ImportCompletedNotification result) => completion.TrySetResult(result);
        service.Completed += Complete;
        try
        {
            service.Run([source], new ImportSelection { User = ["plugins"] },
                items.Select(i => new ImportItemReference { Source = i.Source, SourceId = i.SourceId, Fingerprint = i.Fingerprint }).ToArray());
            return await completion.Task.WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally { service.Completed -= Complete; }
    }

    private static void WriteMarketplace(string root, string document, string manifestFolder, params string[] names)
    {
        Write(root, document, "{\"name\":\"team\",\"plugins\":[" + string.Join(",", names.Select(name =>
            $"{{\"name\":\"{name}\",\"source\":\"./plugins/{name}\"}}")) + "]}");
        foreach (var name in names)
        {
            Write(root, $"plugins/{name}/{manifestFolder}/plugin.json", $"{{\"name\":\"{name}\",\"version\":\"1.0.0\",\"skills\":\"./skills/\"}}");
            Write(root, $"plugins/{name}/skills/{name}/SKILL.md", Skill(name, name + " as published."));
        }
    }

    private static string Skill(string name, string body) => $"---\nname: {name}\ndescription: {name}\n---\n{body}";

    private static void Write(string root, string relative, string text)
    {
        var path = Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
    }

    private sealed class FixtureFetcher(bool fail, Action<string> populate) : IMarketplaceGitFetcher
    {
        public int Calls { get; private set; }
        public MarketplaceSource? Source { get; private set; }

        public Task<string?> FetchAsync(MarketplaceSource source, string destination, CancellationToken ct)
        {
            Calls++;
            Source = source;
            if (fail) throw new MarketplaceException(MarketplaceErrorCodes.FetchFailed, "Fixture fetch failure");
            populate(destination);
            return Task.FromResult<string?>("fixture-revision");
        }

        public Task<string?> ResolveRevisionAsync(MarketplaceSource source, CancellationToken ct) =>
            Task.FromResult<string?>("fixture-revision");
    }
}
