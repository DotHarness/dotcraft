using DotCraft.Protocol.AppServer;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class AppServerBackgroundTaskTests
{
    [Fact]
    public async Task Initialize_AdvertisesBackgroundTasksCapability()
    {
        using var harness = new AppServerTestHarness();

        using var init = await harness.InitializeAsync();

        var caps = init.RootElement.GetProperty("result").GetProperty("capabilities");
        Assert.True(caps.GetProperty("backgroundTasks").GetBoolean());
    }

    [Fact]
    public async Task BackgroundTaskList_ReturnsCustomTaskSummariesAndPassesRunningOnly()
    {
        using var harness = new AppServerTestHarness();
        using var init = await harness.InitializeAsync();
        var startedAt = new DateTimeOffset(2026, 12, 2, 13, 0, 0, TimeSpan.Zero);
        bool? observedRunningOnly = null;
        harness.Service.ListCustomBackgroundTasksHandler = (threadId, runningOnly, _) =>
        {
            observedRunningOnly = runningOnly;
            IReadOnlyList<CustomBackgroundTask> entries =
            [
                new CustomBackgroundTask(
                    new BackgroundTask
                    {
                        TaskId = "job_01234567",
                        Kind = "job",
                        OwnerThreadId = threadId,
                        TurnId = "turn_1",
                        CallId = "call_job_1",
                        Label = "Build bundle",
                        Status = BackgroundTaskStatus.Running,
                        KindStatus = "running",
                        StartedAt = startedAt
                    },
                    "Job")
            ];
            return Task.FromResult(entries);
        };

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            AppServerRpc.BackgroundTaskList.Name,
            new { threadId = "thread_custom" }));

        using var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        Assert.True(observedRunningOnly);

        var item = Assert.Single(response.RootElement.GetProperty("result").GetProperty("tasks").EnumerateArray());
        Assert.Equal("job_01234567", item.GetProperty("taskId").GetString());
        Assert.Equal("job", item.GetProperty("kind").GetString());
        Assert.Equal("Job", item.GetProperty("displayName").GetString());
        Assert.Equal("thread_custom", item.GetProperty("ownerThreadId").GetString());
        Assert.Equal("Build bundle", item.GetProperty("label").GetString());
        Assert.Equal("running", item.GetProperty("status").GetString());
        Assert.Equal("call_job_1", item.GetProperty("callId").GetString());
        Assert.Equal(startedAt, item.GetProperty("startedAt").GetDateTimeOffset());

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            AppServerRpc.BackgroundTaskList.Name,
            new { threadId = "thread_custom", runningOnly = false }));
        using var allResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(allResponse);
        Assert.False(observedRunningOnly);
    }

    [Fact]
    public async Task BackgroundTaskStop_ReturnsUpdatedTaskAndRejectsMissingOrBlankInput()
    {
        using var harness = new AppServerTestHarness();
        using var init = await harness.InitializeAsync();
        harness.Service.StopCustomBackgroundTaskHandler = (threadId, taskId, _) =>
        {
            if (taskId != "job_1")
                throw new KeyNotFoundException($"'{taskId}' matches no custom background task you own.");
            return Task.FromResult(new CustomBackgroundTask(
                new BackgroundTask
                {
                    TaskId = taskId,
                    Kind = "job",
                    OwnerThreadId = threadId,
                    Label = "Run check",
                    Status = BackgroundTaskStatus.Stopped,
                    KindStatus = "cancelled"
                },
                "Job"));
        };

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            AppServerRpc.BackgroundTaskStop.Name,
            new { threadId = "thread_custom", taskId = "job_1" }));
        using var ok = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(ok);
        var task = ok.RootElement.GetProperty("result").GetProperty("task");
        Assert.Equal("job_1", task.GetProperty("taskId").GetString());
        Assert.Equal("stopped", task.GetProperty("status").GetString());

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            AppServerRpc.BackgroundTaskStop.Name,
            new { threadId = "thread_custom", taskId = "term_not_custom" }));
        using var notFound = await harness.Transport.ReadNextSentAsync();
        Assert.True(notFound.RootElement.TryGetProperty("error", out _));

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            AppServerRpc.BackgroundTaskStop.Name,
            new { threadId = "thread_custom", taskId = "   " }));
        using var invalid = await harness.Transport.ReadNextSentAsync();
        Assert.Equal(-32602, invalid.RootElement.GetProperty("error").GetProperty("code").GetInt32());
    }
}
