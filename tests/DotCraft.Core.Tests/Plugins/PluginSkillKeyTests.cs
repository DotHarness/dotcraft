using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Skills;
using Xunit;

namespace DotCraft.Core.Tests.Plugins;

public sealed class PluginSkillKeyTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-plugin-skill-key-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void ListPluginSkills_MatchesTheInstalledMarketplaceKey()
    {
        WriteMarketplacePlugin("demo", "market", "alpha", "beta");
        var loader = Configure(new AppConfig());

        Assert.Equal(["alpha", "beta"], loader.ListPluginSkills("demo@market").Select(skill => skill.Name));
        Assert.Empty(loader.ListPluginSkills("demo@other"));

        loader.SetDisabledSkills(["beta"]);
        Assert.Equal("alpha", Assert.Single(loader.ListPluginSkills("demo@market")).Name);
    }

    [Fact]
    public void ListPluginSkills_MatchesABundledPluginUnderTheBundledMarketplace()
    {
        WriteMarketplacePlugin("demo", null, "alpha");
        var loader = Configure(new AppConfig());

        Assert.Equal("alpha", Assert.Single(loader.ListPluginSkills($"demo@{PluginIds.BundledMarketplace}")).Name);
    }

    [Fact]
    public void ListPluginSkills_IsEmptyForADisabledPlugin()
    {
        WriteMarketplacePlugin("demo", "market", "alpha");
        var config = new AppConfig();
        config.Plugins.DisabledPlugins = ["demo"];

        var loader = Configure(config);

        Assert.Empty(loader.ListPluginSkills("demo@market"));
    }

    private SkillsLoader Configure(AppConfig config)
    {
        config.GlobalConfigPath = Path.Combine(_root, "user", "config.json");
        var botPath = Path.Combine(_root, "workspace", ".craft");
        var loader = new SkillsLoader(botPath);
        PluginRuntimeConfigurator.ConfigureSkillsLoader(loader, config, Path.Combine(_root, "workspace"), botPath);
        return loader;
    }

    private void WriteMarketplacePlugin(string id, string? marketplace, params string[] skills)
    {
        var pluginRoot = Path.Combine(_root, "user", "plugins", id);
        ForeignPluginManifestTests.WriteJson(
            Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"),
            $$"""{ "schemaVersion": 1, "id": "{{id}}", "displayName": "Demo", "skills": "./skills/" }""");
        File.WriteAllText(
            Path.Combine(pluginRoot, ".builtin"),
            marketplace == null ? "fingerprint" : $"fingerprint\nmarketplace={marketplace}");
        foreach (var skill in skills)
            ForeignPluginManifestTests.WriteSkill(pluginRoot, "skills", skill);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }
}
