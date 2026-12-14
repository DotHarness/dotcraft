using System.Text.Json;
using DotCraft.Protocol.AppServer;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class ThreadMcpStartupNotificationTests
{
    [Fact]
    public async Task Resume_DeliversScopedStartupFailureAfterResponse()
    {
        using var harness = new CoreAppServerTestHarness();
        await harness.InitializeAsync();
        var thread = await harness.Service.CreateThreadAsync(harness.Identity);
        var request = harness.BuildRequest(AppServerMethodNames.ThreadResume, new { threadId = thread.Id });
        harness.Service.InstructionSourcesHandler = (id, _) =>
        {
            harness.Connection.QueueMcpStatus(harness.Transport, "unrelated", new() { Name = "other", StartupState = "ready" });
            harness.Connection.QueueMcpStatus(harness.Transport, id, new() { Name = "board", StartupState = "starting" });
            harness.Connection.QueueMcpStatus(harness.Transport, id, new()
            {
                Name = "board", StartupState = "error", StartupDurationMs = 0,
                Origin = DotCraft.Mcp.McpServerOrigin.Thread(id, "board")
            });
            return Task.FromResult<IReadOnlyList<string>>([]);
        };

        await harness.ExecuteRequestAsync(request);
        using var response = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsSuccessResponse(response);
        using var starting = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsNotification(starting, AppServerMethodNames.McpServerStartupStatusUpdated);
        Assert.Equal(JsonValueKind.Null, starting.RootElement.GetProperty("params").GetProperty("durationMs").ValueKind);
        using var terminal = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsNotification(terminal, AppServerMethodNames.McpServerStartupStatusUpdated);
        var update = terminal.RootElement.GetProperty("params");
        Assert.Equal(thread.Id, update.GetProperty("threadId").GetString());
        Assert.Equal("thread", update.GetProperty("origin").GetProperty("kind").GetString());
        Assert.Equal("failed", update.GetProperty("status").GetString());
        Assert.Equal(0, update.GetProperty("durationMs").GetInt64());
    }
}
