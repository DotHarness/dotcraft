using DotCraft.Plugins;
using DotCraft.Sessions;
using DotCraft.Skills;
using Xunit;

namespace DotCraft.Tests.Skills;

public sealed class SkillsLoaderTests : IDisposable
{
    private readonly string _tempRoot = Path.Combine(Path.GetTempPath(), "dotcraft-skillsloader-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void GetSkillInterface_LocalOnlyReadsOwnAssetsAndRejectsOtherParentAndAbsolutePaths()
    {
        Directory.CreateDirectory(_tempRoot);
        var loader = new SkillsLoader(_tempRoot);
        var skillDir = Path.Combine(loader.WorkspaceSkillsPath, "demo-skill");
        Directory.CreateDirectory(Path.Combine(skillDir, "agents"));
        Directory.CreateDirectory(Path.Combine(skillDir, "assets"));
        Directory.CreateDirectory(Path.Combine(skillDir, "other"));
        File.WriteAllText(Path.Combine(skillDir, "SKILL.md"), "---\nname: demo-skill\ndescription: Demo\n---\n# Demo");
        File.WriteAllText(Path.Combine(skillDir, "agents", "openai.yaml"), """
            interface:
              display_name: "Demo Skill"
              short_description: "Short demo"
              icon_small: "./assets/demo.svg"
              icon_large: "./other/secret.svg"
              default_prompt: "Use $demo-skill."
            """);
        File.WriteAllText(Path.Combine(skillDir, "assets", "demo.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\" />");
        File.WriteAllText(Path.Combine(skillDir, "other", "secret.svg"), "<svg />");

        var info = loader.GetSkillInterface("demo-skill");

        Assert.NotNull(info);
        Assert.Equal("Demo Skill", info.DisplayName);
        Assert.Equal("Short demo", info.ShortDescription);
        Assert.StartsWith("data:image/svg+xml;base64,", info.IconSmallDataUrl);
        Assert.Null(info.IconLargeDataUrl);
        Assert.Equal("Use $demo-skill.", info.DefaultPrompt);

        var sharedAssets = Path.Combine(_tempRoot, "assets");
        Directory.CreateDirectory(sharedAssets);
        var sharedIcon = Path.Combine(sharedAssets, "shared.svg");
        File.WriteAllText(sharedIcon, "<svg />");

        foreach (var iconPath in new[] { "../../assets/shared.svg", sharedIcon.Replace('\\', '/') })
        {
            WriteInterface(skillDir, iconPath);

            var rejected = loader.GetSkillInterface("demo-skill");

            Assert.NotNull(rejected);
            Assert.Equal("Demo Skill", rejected.DisplayName);
            Assert.Null(rejected.IconSmallDataUrl);
        }
    }

    [Fact]
    public void GetSkillInterface_PluginSharedReadsLocalAndPluginAssets()
    {
        var loader = new SkillsLoader(_tempRoot);
        var pluginRoot = Path.Combine(_tempRoot, "plugin");
        var skillsPath = Path.Combine(pluginRoot, "skills");
        var skillDir = WriteSkill(skillsPath, "demo-skill");
        Directory.CreateDirectory(Path.Combine(skillDir, "assets"));
        Directory.CreateDirectory(Path.Combine(pluginRoot, "assets"));
        File.WriteAllText(Path.Combine(skillDir, "assets", "local.svg"), "<svg />");
        File.WriteAllText(Path.Combine(pluginRoot, "assets", "shared.svg"), "<svg />");
        File.WriteAllText(Path.Combine(skillDir, "agents", "openai.yaml"), """
            interface:
              display_name: "Demo Skill"
              icon_small: "./assets/local.svg"
              icon_large: "../../assets/shared.svg"
            """);
        loader.SetPluginSkillSources([
            new SkillsLoader.PluginSkillSource("demo-plugin", "demo-plugin", "Demo Plugin", skillsPath, pluginRoot)
        ]);

        var info = loader.GetSkillInterface("demo-skill");

        Assert.NotNull(info);
        Assert.StartsWith("data:image/svg+xml;base64,", info.IconSmallDataUrl);
        Assert.StartsWith("data:image/svg+xml;base64,", info.IconLargeDataUrl);
    }

    [Fact]
    public void GetPluginSkillInterfaceFromFile_RejectsPathsOutsideSharedAssets()
    {
        var pluginRoot = Path.Combine(_tempRoot, "plugin");
        var skillDir = WriteSkill(Path.Combine(pluginRoot, "skills"), "demo-skill");
        var otherDir = Path.Combine(pluginRoot, "other");
        Directory.CreateDirectory(otherDir);
        File.WriteAllText(Path.Combine(otherDir, "other.svg"), "<svg />");
        var outsideIcon = Path.Combine(_tempRoot, "outside.svg");
        File.WriteAllText(outsideIcon, "<svg />");

        foreach (var iconPath in new[]
                 {
                     "../../other/other.svg",
                     "../../../outside.svg",
                     outsideIcon.Replace('\\', '/')
                 })
        {
            WriteInterface(skillDir, iconPath);

            var info = SkillsLoader.GetPluginSkillInterfaceFromFile(
                Path.Combine(skillDir, "SKILL.md"),
                pluginRoot);

            Assert.NotNull(info);
            Assert.Equal("Demo Skill", info.DisplayName);
            Assert.Null(info.IconSmallDataUrl);
        }
    }

    [Fact]
    public void DeployBuiltInSkills_WritesCanonicalProductVersionAndIncludesAutomations()
    {
        Directory.CreateDirectory(_tempRoot);
        var loader = new SkillsLoader(_tempRoot);

        loader.DeployBuiltInSkills();

        Assert.Equal(
            PluginHostVersion.Current.ProductText,
            File.ReadAllText(Path.Combine(
                loader.WorkspaceSkillsPath,
                "plugin-creator",
                ".builtin")));
        var skill = loader.ResolveSkillInfo("automations");
        Assert.NotNull(skill);
        Assert.Equal("builtin", skill.Source);
        Assert.Contains("Automation", loader.LoadSkill("automations"));
    }

    [Fact]
    public void UnavailableBuiltIn_IsNotListedOrLoaded_AndFilesRemain()
    {
        const string name = "unavailable-test-skill";
        var loader = new SkillsLoader(_tempRoot);
        var directory = Path.Combine(loader.WorkspaceSkillsPath, name);
        Directory.CreateDirectory(directory);
        var source = Path.Combine(directory, "SKILL.md");
        File.WriteAllText(source, $"---\nname: {name}\ndescription: Unavailable built-in\n---\nUnavailable instructions");
        File.WriteAllText(Path.Combine(directory, ".builtin"), "unavailable-version");

        Assert.Null(loader.LoadSkill(name));
        loader.DeployBuiltInSkills();

        Assert.DoesNotContain(loader.ListSkills(), skill => skill.Name == name);
        Assert.Null(loader.ResolveSkillInfo(name));
        Assert.Null(loader.LoadSkill(name));
        Assert.Null(loader.LoadSkillBody(name));
        Assert.Contains("Unavailable instructions", File.ReadAllText(source));
        Assert.Equal("unavailable-version", File.ReadAllText(Path.Combine(directory, ".builtin")));
        Assert.NotNull(loader.LoadSkill("plugin-creator"));
    }

    [Fact]
    public void UnavailableBuiltIn_DoesNotHideSameNameUserSkill()
    {
        var userSkills = Path.Combine(_tempRoot, "user-skills");
        var loader = new SkillsLoader(_tempRoot, userSkills);
        var unavailable = Path.Combine(loader.WorkspaceSkillsPath, "unavailable-test-skill");
        var user = Path.Combine(userSkills, "unavailable-test-skill");
        Directory.CreateDirectory(unavailable);
        Directory.CreateDirectory(user);
        File.WriteAllText(Path.Combine(unavailable, "SKILL.md"), "Unavailable instructions");
        File.WriteAllText(Path.Combine(unavailable, ".builtin"), "unavailable-version");
        File.WriteAllText(Path.Combine(user, "SKILL.md"), "---\nname: unavailable-test-skill\ndescription: User skill\n---\nUser instructions");

        Assert.Equal("user", loader.ResolveSkillInfo("unavailable-test-skill")!.Source);
        Assert.Contains("User instructions", loader.LoadSkill("unavailable-test-skill"));

        File.Delete(Path.Combine(unavailable, ".builtin"));
        File.WriteAllText(Path.Combine(unavailable, "SKILL.md"), "---\nname: unavailable-test-skill\ndescription: Workspace skill\n---\nWorkspace instructions");
        loader.DeployBuiltInSkills();
        Assert.Equal("workspace", loader.ResolveSkillInfo("unavailable-test-skill")!.Source);
        Assert.Contains("Workspace instructions", loader.LoadSkill("unavailable-test-skill"));
    }

    [Fact]
    public void SharedRoot_SkillsAreUserSourceButTheUserRootWinsOnDuplicateName()
    {
        var userSkills = Path.Combine(_tempRoot, "user-skills");
        var sharedSkills = Path.Combine(_tempRoot, "shared-skills");
        var loader = new SkillsLoader(_tempRoot, userSkills, sharedSkillsPath: sharedSkills);
        WriteSkill(sharedSkills, "shared-only-skill", "Shared instructions");
        WriteSkill(userSkills, "duplicate-skill", "User instructions");
        WriteSkill(sharedSkills, "duplicate-skill", "Shared instructions");

        var shared = loader.ResolveSkillInfo("shared-only-skill");
        Assert.NotNull(shared);
        Assert.Equal("user", shared.Source);
        Assert.StartsWith(sharedSkills, shared.Path);
        Assert.Contains("Shared instructions", loader.LoadSkill("shared-only-skill"));

        var info = loader.ResolveSkillInfo("duplicate-skill");

        Assert.Equal("user", info!.Source);
        Assert.StartsWith(userSkills, info.Path);
        Assert.Contains("User instructions", loader.LoadSkill("duplicate-skill"));
        Assert.Single(loader.ListSkills(), skill => skill.Name == "duplicate-skill");
    }

    [Fact]
    public void WorkspaceSharedRoots_WalkUpToTheRepositoryRootNearestFirst()
    {
        var repository = Path.Combine(_tempRoot, "repo");
        var workspace = Path.Combine(repository, "packages", "app");
        Directory.CreateDirectory(Path.Combine(repository, ".git"));
        Directory.CreateDirectory(workspace);
        var standalone = Path.Combine(_tempRoot, "standalone");
        Directory.CreateDirectory(standalone);

        Assert.Equal(
            [
                Path.Combine(workspace, ".agents", "skills"),
                Path.Combine(repository, "packages", ".agents", "skills"),
                Path.Combine(repository, ".agents", "skills")
            ],
            SkillsLoader.FindWorkspaceSharedSkillsPaths(workspace));
        Assert.Equal(
            [Path.Combine(standalone, ".agents", "skills")],
            SkillsLoader.FindWorkspaceSharedSkillsPaths(standalone));
    }

    [Fact]
    public void WorkspaceSharedRoots_AreWorkspaceSourceBelowCraftSkillsAndAbovePlugins()
    {
        var nearShared = Path.Combine(_tempRoot, "app", ".agents", "skills");
        var farShared = Path.Combine(_tempRoot, ".agents", "skills");
        var pluginRoot = Path.Combine(_tempRoot, "plugin");
        var pluginSkills = Path.Combine(pluginRoot, "skills");
        var loader = new SkillsLoader(_tempRoot, workspaceSharedSkillsPaths: [nearShared, farShared]);
        loader.SetPluginSkillSources([new SkillsLoader.PluginSkillSource("demo-plugin", "demo-plugin", "Demo Plugin", pluginSkills, pluginRoot)]);
        WriteSkill(loader.WorkspaceSkillsPath, "craft-wins", "Craft instructions");
        WriteSkill(nearShared, "craft-wins", "Shared instructions");
        WriteSkill(nearShared, "nearest-wins", "Near instructions");
        WriteSkill(farShared, "nearest-wins", "Far instructions");
        WriteSkill(farShared, "shared-beats-plugin", "Shared instructions");
        WriteSkill(pluginSkills, "shared-beats-plugin", "Plugin instructions");

        var shared = loader.ResolveSkillInfo("shared-beats-plugin");
        Assert.Equal("workspace", shared!.Source);
        Assert.StartsWith(farShared, shared.Path);
        Assert.Contains("Shared instructions", loader.LoadSkill("shared-beats-plugin"));
        Assert.Contains("Craft instructions", loader.LoadSkill("craft-wins"));
        Assert.Contains("Near instructions", loader.LoadSkill("nearest-wins"));
        Assert.True(loader.TryResolveSkillDirectory(Path.Combine(nearShared, "nearest-wins", "SKILL.md"), out var name, out _));
        Assert.Equal("nearest-wins", name);
    }

    [Fact]
    public void DeclaredRequirements_DoNotFilterDiscoveryCatalogOrAlwaysSkills()
    {
        var sharedSkills = Path.Combine(_tempRoot, "shared-skills");
        var loader = new SkillsLoader(_tempRoot, sharedSkillsPath: sharedSkills);
        var skillDir = Path.Combine(sharedSkills, "declarative-requirements");
        Directory.CreateDirectory(skillDir);
        File.WriteAllText(
            Path.Combine(skillDir, "SKILL.md"),
            "---\nname: declarative-requirements\ndescription: Declarative requirements\nbins: command-that-does-not-exist-dotcraft\nenv: DOTCRAFT_TEST_ENV_THAT_DOES_NOT_EXIST\ntools: ToolThatDoesNotExist\n---\nInstructions");

        var skill = Assert.Single(loader.ListSkills(), candidate => candidate.Name == "declarative-requirements");
        var metadata = loader.GetSkillMetadata(skill.Name);
        var entry = Assert.Single(
            loader.ListCatalog(),
            candidate => candidate.Name == "declarative-requirements");

        Assert.Equal("command-that-does-not-exist-dotcraft", metadata!["bins"]);
        Assert.Equal("Declarative requirements", entry.Description);
        Assert.False(entry.AlwaysLoaded);

        var alwaysDir = Path.Combine(loader.WorkspaceSkillsPath, "always-declarative");
        Directory.CreateDirectory(alwaysDir);
        File.WriteAllText(
            Path.Combine(alwaysDir, "SKILL.md"),
            "---\nname: always-declarative\ndescription: Always loaded\nalways: true\nbins: command-that-does-not-exist-dotcraft\ntools: ToolThatDoesNotExist\n---\nAlways instructions");

        Assert.Contains("always-declarative", loader.GetAlwaysSkills());
        Assert.Contains("Always instructions", loader.LoadSkillsForContext(loader.GetAlwaysSkills()));
    }

    [Fact]
    public void ListCatalog_LeavesOutDisabledSkillsAndThoseThePolicyExcludes()
    {
        var loader = new SkillsLoader(_tempRoot);
        foreach (var name in new[] { "allowed", "denied", "disabled", "unlisted" })
            WriteSkill(loader.WorkspaceSkillsPath, name);
        loader.SetDisabledSkills(["disabled"]);
        var policy = new ThreadSkillsPolicy { Allow = ["Allowed", "denied", "disabled"], Deny = ["DENIED"] };

        var names = loader.ListCatalog(policy).Select(entry => entry.Name);

        Assert.Equal(["allowed"], names);
    }

    [Fact]
    public void SettledSkillFiles_RewrittenWithSameSizeReturnNewMetadataAndIcon()
    {
        var loader = new SkillsLoader(_tempRoot);
        var skillDir = Path.Combine(loader.WorkspaceSkillsPath, "settled");
        Directory.CreateDirectory(Path.Combine(skillDir, "assets"));
        Directory.CreateDirectory(Path.Combine(skillDir, "agents"));
        File.WriteAllText(Path.Combine(skillDir, "SKILL.md"), "---\nname: settled\ndescription: first\n---\nBody");
        File.WriteAllText(Path.Combine(skillDir, "assets", "icon.svg"), "<svg id=\"a\"/>");
        WriteInterface(skillDir, "./assets/icon.svg");
        var settledUtc = DateTime.UtcNow.AddHours(-1);
        foreach (var file in Directory.EnumerateFiles(skillDir, "*", SearchOption.AllDirectories))
            File.SetLastWriteTimeUtc(file, settledUtc);
        Assert.Equal("first", loader.GetSkillMetadata("settled")!["description"]);
        var firstIcon = loader.GetSkillInterface("settled")!.IconSmallDataUrl;

        File.WriteAllText(Path.Combine(skillDir, "SKILL.md"), "---\nname: settled\ndescription: later\n---\nBody");
        File.WriteAllText(Path.Combine(skillDir, "assets", "icon.svg"), "<svg id=\"b\"/>");

        Assert.Equal("later", loader.GetSkillMetadata("settled")!["description"]);
        Assert.NotEqual(firstIcon, loader.GetSkillInterface("settled")!.IconSmallDataUrl);
    }

    [Fact]
    public void RefreshDescriptors_ReturnsReplacedSkillFilesThatKeptSizeAndWriteTime()
    {
        var loader = new SkillsLoader(_tempRoot);
        var skillDir = Path.Combine(loader.WorkspaceSkillsPath, "replaced");
        Directory.CreateDirectory(Path.Combine(skillDir, "assets"));
        Directory.CreateDirectory(Path.Combine(skillDir, "agents"));
        var skillFile = Path.Combine(skillDir, "SKILL.md");
        var iconFile = Path.Combine(skillDir, "assets", "icon.svg");
        File.WriteAllText(skillFile, "---\nname: replaced\ndescription: first\n---\nBody");
        File.WriteAllText(iconFile, "<svg id=\"a\"/>");
        WriteInterface(skillDir, "./assets/icon.svg");
        var settledUtc = DateTime.UtcNow.AddHours(-1);
        foreach (var file in Directory.EnumerateFiles(skillDir, "*", SearchOption.AllDirectories))
            File.SetLastWriteTimeUtc(file, settledUtc);
        Assert.Equal("first", loader.GetSkillMetadata("replaced")!["description"]);
        var firstIcon = loader.GetSkillInterface("replaced")!.IconSmallDataUrl;

        File.WriteAllText(skillFile, "---\nname: replaced\ndescription: later\n---\nBody");
        File.WriteAllText(iconFile, "<svg id=\"b\"/>");
        File.SetLastWriteTimeUtc(skillFile, settledUtc);
        File.SetLastWriteTimeUtc(iconFile, settledUtc);
        loader.RefreshDescriptors();

        Assert.Equal("later", loader.GetSkillMetadata("replaced")!["description"]);
        Assert.NotEqual(firstIcon, loader.GetSkillInterface("replaced")!.IconSmallDataUrl);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempRoot))
                Directory.Delete(_tempRoot, recursive: true);
        }
        catch
        {
        }
    }

    private static void WriteSkill(string skillsPath, string name, string body)
    {
        var skillDir = Path.Combine(skillsPath, name);
        Directory.CreateDirectory(skillDir);
        var content = string.Join(
            Environment.NewLine,
            "---",
            $"name: {name}",
            "description: Demo",
            "---",
            body);
        File.WriteAllText(Path.Combine(skillDir, "SKILL.md"), content);
    }

    private static string WriteSkill(string skillsPath, string name)
    {
        var skillDir = Path.Combine(skillsPath, name);
        Directory.CreateDirectory(Path.Combine(skillDir, "agents"));
        File.WriteAllText(
            Path.Combine(skillDir, "SKILL.md"),
            $"---\nname: {name}\ndescription: Demo\n---\n# Demo");
        return skillDir;
    }

    private static void WriteInterface(string skillDir, string iconPath)
    {
        File.WriteAllText(Path.Combine(skillDir, "agents", "openai.yaml"), $$"""
            interface:
              display_name: "Demo Skill"
              icon_small: "{{iconPath}}"
            """);
    }
}
