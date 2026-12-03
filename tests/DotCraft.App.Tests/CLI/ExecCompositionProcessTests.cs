using System.Text.Json.Nodes;
using Xunit;

namespace DotCraft.Tests.CLI;

public sealed class ExecCompositionProcessTests : ExecProcessTestBase
{
    [Theory]
    [InlineData("--system-prompt", "Summarize only.", """{"systemPrompt":"Summarize only."}""")]
    [InlineData("--append-system-prompt", "Be concise.", """{"appendSystemPrompt":"Be concise."}""")]
    [InlineData("--tools", "ReadFile, GrepFiles", """{"tools":["ReadFile","GrepFiles"]}""")]
    [InlineData("--tools", "", """{"tools":[]}""")]
    public async Task OverridesAreIndependent(string option, string value, string expected)
    {
        await using var server = await ExecFakeAppServer.StartAsync(new()
        {
            AdvertiseThreadComposition = true,
            CompositionApplied = true
        });

        var result = await RunExecAsync(server, [option, value, "task"]);

        Assert.Equal(0, result.ExitCode);
        var start = Assert.Single(server.ParamsOf("thread/start"));
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), start["composition"]), start.ToJsonString());
        Assert.Equal("task", TurnText(server));
    }

    [Fact]
    public async Task ReplacementAppendAndNoToolsCanBeCombined()
    {
        await using var server = await ExecFakeAppServer.StartAsync(new()
        {
            AdvertiseThreadComposition = true,
            CompositionApplied = true
        });

        var result = await RunExecAsync(server,
            ["--system-prompt", "", "--append-system-prompt", "Be concise.", "--tools=none", "task"]);

        Assert.Equal(0, result.ExitCode);
        var start = Assert.Single(server.ParamsOf("thread/start"));
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"systemPrompt":"","appendSystemPrompt":"Be concise.","tools":[]}"""),
            start["composition"]), start.ToJsonString());
        Assert.Equal("task", TurnText(server));
    }

    [Fact]
    public async Task DefaultToolsDoesNotRequireCompositionSupportOrSendAnOverride()
    {
        await using var server = await ExecFakeAppServer.StartAsync();

        var result = await RunExecAsync(server, ["--tools", "default", "task"]);

        Assert.Equal(0, result.ExitCode);
        Assert.False(Assert.Single(server.ParamsOf("thread/start")).AsObject().ContainsKey("composition"));
    }

    [Fact]
    public async Task MissingCapabilityKeepsTheCliFromCreatingAThread()
    {
        await using var server = await ExecFakeAppServer.StartAsync();

        var result = await RunExecAsync(server, ["--tools=none", "task"]);

        Assert.Equal(1, result.ExitCode);
        Assert.Contains("does not support custom system prompts or tool selection", result.StandardError, StringComparison.Ordinal);
        Assert.Equal("initialize", Assert.Single(server.Requests).Method);
    }

    [Fact]
    public async Task MissingAcknowledgmentDoesNotStartATurnOrRetryDefaultCreation()
    {
        await using var server = await ExecFakeAppServer.StartAsync(new() { AdvertiseThreadComposition = true });

        var result = await RunExecAsync(server, ["--system-prompt", "", "task"]);

        Assert.Equal(1, result.ExitCode);
        Assert.Contains("No turn was started", result.StandardError, StringComparison.Ordinal);
        Assert.Single(server.ParamsOf("thread/start"));
        Assert.Empty(server.ParamsOf("turn/start"));
    }

    [Fact]
    public async Task InvalidParamsReportsTheDetailsAsAUsageErrorWithoutStartingATurn()
    {
        await using var server = await ExecFakeAppServer.StartAsync(new()
        {
            AdvertiseThreadComposition = true,
            ThreadCompositionError = "Unknown tool 'DoesNotExist'."
        });

        var result = await RunExecAsync(server, ["--tools", "DoesNotExist", "task"]);

        Assert.Equal(2, result.ExitCode);
        Assert.Contains("Unknown tool 'DoesNotExist'.", result.StandardError, StringComparison.Ordinal);
        Assert.Single(server.ParamsOf("thread/start"));
        Assert.Empty(server.ParamsOf("turn/start"));
    }

    [Theory]
    [InlineData("--system-prompt")]
    [InlineData("--append-system-prompt")]
    [InlineData("--tools")]
    public async Task ResumeRejectsCompositionFlagsBeforeConnecting(string option)
    {
        await using var server = await ExecFakeAppServer.StartAsync();

        var result = await RunExecAsync(server, ["resume", "thread_1", option, "value", "task"]);

        Assert.Equal(2, result.ExitCode);
        Assert.Contains(option, result.StandardError, StringComparison.Ordinal);
        Assert.Empty(server.Requests);
    }
}
