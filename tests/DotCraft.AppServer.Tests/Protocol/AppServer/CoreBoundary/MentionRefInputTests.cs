using DotCraft.AppServer;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using DotCraft.Skills;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class MentionRefInputTests : IDisposable
{
    private const string MentionPath = "plugin://demo@market?browserFamily=edge";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-mention-ref-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task TurnEnqueue_KeepsTheMentionNativeAndMaterializesThePluginSkills()
    {
        var loader = CreateLoader(out var skillPaths);
        using var harness = new AppServerTestHarness(skillsLoader: loader);
        await harness.InitializeAsync();
        var thread = await harness.Service.CreateThreadAsync(harness.Identity);

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.TurnEnqueue, new
        {
            threadId = thread.Id,
            input = new object[]
            {
                new { type = "text", text = "Open " },
                new { type = "mentionRef", name = " Edge ", path = $" {MentionPath} " },
                new { type = "mentionRef", name = " ", path = MentionPath },
                new { type = "mentionRef", name = "Edge", path = "" },
                new { type = "mentionRef", name = "Edge", path = "https://example.test" }
            }
        }));

        using var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        var queued = response.RootElement.GetProperty("result").GetProperty("queuedInput");
        Assert.Equal("Open @Edge", queued.GetProperty("displayText").GetString());
        var native = queued.GetProperty("nativeInputParts").EnumerateArray().ToArray();
        Assert.Equal(2, native.Length);
        Assert.Equal("mentionRef", native[1].GetProperty("type").GetString());
        Assert.Equal("Edge", native[1].GetProperty("name").GetString());
        Assert.Equal(MentionPath, native[1].GetProperty("path").GetString());

        var materialized = queued.GetProperty("materializedInputParts").EnumerateArray().ToArray();
        Assert.Equal(2, materialized.Length);
        var mentionText = materialized[1].GetProperty("text").GetString()!;
        Assert.Contains(MentionPath, mentionText);
        Assert.Equal(2, CountSkillBlocks(mentionText));
        Assert.All(skillPaths, path => Assert.Contains($"<path>{path}</path>", mentionText));

        await harness.Service.TryStartNextQueuedTurnAsync(thread.Id);
        var replayed = harness.Service.LastSubmittedContent.OfType<TextContent>().Select(content => content.Text);
        Assert.Contains(mentionText, replayed);
    }

    [Fact]
    public void Materialize_MissingPluginKeepsOnlyTheSelection()
    {
        var service = new InputMaterializationService(CreateLoader(out _));

        var result = service.Materialize(
        [
            new SessionInputPart { Type = "mentionRef", Name = "Absent", Path = "plugin://absent@market" }
        ]);

        var text = Assert.Single(result.MaterializedInputParts).Text!;
        Assert.Contains("plugin://absent@market", text);
        Assert.Equal(0, CountSkillBlocks(text));
        Assert.Equal("@Absent", result.DisplayText);
    }

    private SkillsLoader CreateLoader(out string[] skillPaths)
    {
        var pluginRoot = Path.Combine(_root, "plugin");
        var skillsPath = Path.Combine(pluginRoot, "skills");
        skillPaths = new[] { "alpha", "beta" }.Select(name => WriteSkill(skillsPath, name)).ToArray();
        var otherSkills = Path.Combine(_root, "other", "skills");
        WriteSkill(otherSkills, "gamma");

        var loader = new SkillsLoader(Path.Combine(_root, "workspace"));
        loader.SetPluginSkillSources(
        [
            new SkillsLoader.PluginSkillSource("demo", "demo@market", "Demo", skillsPath, pluginRoot),
            new SkillsLoader.PluginSkillSource("other", "other@market", "Other", otherSkills, Path.GetDirectoryName(otherSkills)!)
        ]);
        return loader;
    }

    private static string WriteSkill(string skillsPath, string name)
    {
        var dir = Path.Combine(skillsPath, name);
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, "SKILL.md");
        File.WriteAllText(path, $"---\nname: {name}\ndescription: {name}\n---\n\nBody.\n");
        return path;
    }

    private static int CountSkillBlocks(string text) => text.Split("<skill>").Length - 1;

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }
}
