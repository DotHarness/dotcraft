using System.Text.Json;
using DotCraft.Sessions;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Core.Tests.Tools;

public sealed class UserCoordinationToolsTests
{
    [Fact]
    public async Task RequestUserInputAsync_ValidatesAndDispatches()
    {
        var asked = new List<IReadOnlyList<AsyncUserInputQuestion>>();
        var invocation = Invocation(new UserCoordinationRuntimeContext(
            (questions, _) =>
            {
                asked.Add(questions);
                return Task.CompletedTask;
            }));
        var tools = new UserCoordinationTools();

        Assert.Contains("error", await tools.RequestUserInputAsync([], invocation));
        Assert.Contains("error", await tools.RequestUserInputAsync([new() { Title = "  " }], invocation));
        Assert.Contains("error", await tools.RequestUserInputAsync([new() { Title = "Pick", Options = [] }], invocation));
        Assert.Contains("error", await tools.RequestUserInputAsync([new() { Title = "Pick", Options = ["A", " "] }], invocation));
        var result = await tools.RequestUserInputAsync(
            [new() { Title = " Stop Play Mode? ", Options = [" Yes ", "Later"] }, new() { Title = "Outline color?" }],
            invocation);

        var questions = Assert.Single(asked);
        Assert.Equal("Stop Play Mode?", questions[0].Title);
        Assert.Equal(["Yes", "Later"], questions[0].Options);
        Assert.Equal("Outline color?", questions[1].Title);
        Assert.Null(questions[1].Options);
        Assert.True(JsonDocument.Parse(result).RootElement.GetProperty("accepted").GetBoolean());
    }

    [Fact]
    public async Task ChildThread_CannotAskTheUser()
    {
        var asked = false;
        var invocation = Invocation(new UserCoordinationRuntimeContext(
            (_, _) =>
            {
                asked = true;
                return Task.CompletedTask;
            }), topLevel: false);
        var tools = new UserCoordinationTools();

        var message = JsonDocument.Parse(await tools.RequestUserInputAsync([new() { Title = "Ask now" }], invocation)).RootElement;

        Assert.True(message.TryGetProperty("error", out _));
        Assert.False(asked);
    }

    private static ToolInvocationContext Invocation(UserCoordinationRuntimeContext coordination, bool topLevel = true) =>
        TurnToolInvocation.For(new TurnToolServices { IsTopLevelThread = topLevel, UserCoordination = coordination });
}
