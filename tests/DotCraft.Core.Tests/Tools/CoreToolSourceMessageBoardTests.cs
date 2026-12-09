using DotCraft.Configuration;
using DotCraft.Security;
using DotCraft.Skills;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class CoreToolSourceMessageBoardTests : IDisposable
{
    private readonly string _workspace = Path.Combine(
        Path.GetTempPath(), "dotcraft-coretool-board-tests", Guid.NewGuid().ToString("N"));

    public CoreToolSourceMessageBoardTests() => Directory.CreateDirectory(_workspace);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Board_tools_are_registered_only_when_enabled(bool enable)
    {
        var config = AppConfigTestFactory.CreateOpenAI();
        if (enable)
            config.SubAgent.MessageBoardEnabled = true;
        var source = new CoreToolSource(
            config,
            TestModelProviderRegistry.Create(),
            new SkillsLoader(_workspace),
            new AutoApproveApprovalService(),
            new StubBackgroundTerminalService());

        var registrations = await source.GetRegistrationsAsync(new ToolPlanningContext(
            "thread-board", null, _workspace, Path.Combine(_workspace, ".craft"), null, [], 1,
            workspaceRoots: [_workspace]));
        var boardTools = registrations
            .Select(registration => registration.Definition.Name.Name)
            .Where(name => name.StartsWith("Board", StringComparison.Ordinal))
            .ToList();

        Assert.Contains(registrations, registration => registration.Definition.Name.Name == "SpawnAgent");
        if (enable)
            Assert.Equal(9, boardTools.Count);
        else
            Assert.Empty(boardTools);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_workspace, recursive: true);
        }
        catch
        {
        }
    }
}
