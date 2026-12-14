using System.Text.Json;
using DotCraft.Protocol.AppServer;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class ThreadMcpStartupNotificationTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Resume_DeliversScopedStartupFailureAfterResponse(bool completesAfterResponse)
    {
        using var harness = new CoreAppServerTestHarness();
        await harness.InitializeAsync();
        var thread = await harness.Service.CreateThreadAsync(harness.Identity);
        var request = harness.BuildRequest(AppServerMethodNames.ThreadResume, new { threadId = thread.Id });
        void ReportFailure() => harness.Connection.QueueMcpStatus(harness.Transport, thread.Id, new()
        {
            Name = "board", StartupState = "error", StartupDurationMs = 0,
            Origin = DotCraft.Mcp.McpServerOrigin.Thread(thread.Id, "board")
        });

        harness.Service.InstructionSourcesHandler = (id, _) =>
        {
            harness.Connection.QueueMcpStatus(harness.Transport, "unrelated", new() { Name = "other", StartupState = "ready" });
            harness.Connection.QueueMcpStatus(harness.Transport, id, new() { Name = "board", StartupState = "idle" });
            harness.Connection.QueueMcpStatus(harness.Transport, id, new() { Name = "board", StartupState = "starting" });
            if (!completesAfterResponse)
                ReportFailure();
            return Task.FromResult<IReadOnlyList<string>>([]);
        };

        await harness.ExecuteRequestAsync(request);
        using var response = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsSuccessResponse(response);
        using var starting = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsNotification(starting, AppServerMethodNames.McpServerStartupStatusUpdated);
        Assert.Equal("starting", starting.RootElement.GetProperty("params").GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, starting.RootElement.GetProperty("params").GetProperty("durationMs").ValueKind);
        if (completesAfterResponse)
            ReportFailure();
        using var terminal = await harness.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsNotification(terminal, AppServerMethodNames.McpServerStartupStatusUpdated);
        var update = terminal.RootElement.GetProperty("params");
        Assert.Equal(thread.Id, update.GetProperty("threadId").GetString());
        Assert.Equal("thread", update.GetProperty("origin").GetProperty("kind").GetString());
        Assert.Equal("failed", update.GetProperty("status").GetString());
        Assert.Equal(0, update.GetProperty("durationMs").GetInt64());
    }
}
