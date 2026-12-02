using DotCraft.Contributions;
using DotCraft.Sessions;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionTaskNotificationTests
{
    [Fact]
    public async Task CustomBackgroundTaskKind_SupportsRegistryLookupStopAndHasBackgroundWork()
    {
        var registry = new ContributionRegistry();
        var customKind = new FakeCustomTaskKind();
        using var handle = registry.Add<IBackgroundTaskKind>(customKind);
        await using var harness = await CreateHarnessAsync(contributions: registry);

        var task = customKind.AddRunning(harness.ThreadId, "job_0123456789ab", "Build bundle");

        Assert.True(harness.Service.HasBackgroundWork(harness.ThreadId));
        Assert.False(AgentControlToolPolicy.Governs(nameof(BackgroundTaskTools.TaskStop), task.TaskId, registry));
        Assert.True(AgentControlToolPolicy.Governs(nameof(BackgroundTaskTools.TaskStop), "/root/worker", registry));

        var listed = await harness.Service.ListBackgroundTasksAsync(harness.ThreadId);
        Assert.Contains(listed, item => item.TaskId == task.TaskId && item.Kind == "job" && item.Status == BackgroundTaskStatus.Running);

        var stopped = await harness.Service.StopBackgroundTaskAsync(harness.ThreadId, task.TaskId);
        Assert.Equal("job", stopped.Kind);
        Assert.Equal(BackgroundTaskStatus.Stopped, stopped.Status);
        Assert.True(task.Latch!.Notified);
        Assert.False(harness.Service.HasBackgroundWork(harness.ThreadId));
    }

    [Fact]
    public async Task CustomBackgroundTaskEnding_WakesIdleThreadWithNamespacedTriggerAndSkipsUserPromptHook()
    {
        var registry = new ContributionRegistry();
        using var handle = registry.Add<IBackgroundTaskKind>(new FakeCustomTaskKind());
        var hook = CreateUserPromptHook(TestHookCommands.StderrAndExit("prompt denied", 2));
        await using var harness = await CreateHarnessAsync(hookRunner: hook, contributions: registry);

        await harness.Service.NotifyBackgroundTaskEndedAsync(new BackgroundTaskEnding
        {
            TaskId = "job_abcdef012345",
            Kind = "job",
            OwnerThreadId = harness.ThreadId,
            Label = "Build bundle",
            Status = BackgroundTaskStatus.Completed,
            KindStatus = "completed",
            Summary = "Background job job_abcdef012345 finished.",
            Result = "{\"ok\":true}",
            NotificationId = "job-notice-1"
        });
        var thread = await WaitForThreadAsync(harness, t => t.Turns.Count == 1 && t.Turns[0].Status == TurnStatus.Completed);

        var input = Assert.Single(thread.Turns).Input!.AsUserMessage!;
        Assert.Equal("task:job", input.TriggerKind);
        Assert.Equal("Build bundle", input.TriggerLabel);
        Assert.Equal("job_abcdef012345", input.TriggerRefId);
        Assert.Equal("completed", input.TriggerStatus);
        Assert.Equal("Job Build bundle finished", input.Text);
        var envelope = Assert.Single(harness.Client.Notifications);
        Assert.Contains("<task_id>job_abcdef012345</task_id>", envelope);
        Assert.Contains("{\"ok\":true}", envelope);

        await harness.Service.NotifyBackgroundTaskEndedAsync(new BackgroundTaskEnding
        {
            TaskId = "job_abcdef012345",
            Kind = "job",
            OwnerThreadId = harness.ThreadId,
            Label = "Build bundle",
            Status = BackgroundTaskStatus.Completed,
            KindStatus = "completed",
            Summary = "Duplicate notice",
            NotificationId = "job-notice-1"
        });
        await Task.Delay(150);
        var afterRetry = await harness.Service.GetThreadAsync(harness.ThreadId);
        Assert.Single(afterRetry.Turns);
        Assert.Empty(afterRetry.QueuedInputs);
    }

    [Fact]
    public async Task CustomBackgroundTaskEnding_RespectsDisplayTextOverrideAndDeliveryOff()
    {
        await using var harness = await CreateHarnessAsync(config => config.Tools.BackgroundTasks.CompletionDelivery = "off");

        await harness.Service.NotifyBackgroundTaskEndedAsync(new BackgroundTaskEnding
        {
            TaskId = "job_11223344",
            Kind = "job",
            OwnerThreadId = harness.ThreadId,
            Label = "Build",
            Status = BackgroundTaskStatus.Completed,
            KindStatus = "completed",
            Summary = "Build job finished.",
            DisplayText = "Build job finished"
        });

        var held = await harness.Service.GetThreadAsync(harness.ThreadId);
        Assert.Empty(held.Turns);
        var queued = Assert.Single(held.QueuedInputs);
        Assert.Equal("task:job", queued.TriggerKind);
        Assert.Equal("Build job finished", queued.DisplayText);

        await harness.RunUserTurnAsync("check result");

        var afterTurn = await harness.Service.GetThreadAsync(harness.ThreadId);
        var turn = Assert.Single(afterTurn.Turns);
        var admitted = Assert.Single(turn.Items, item => item.AsUserMessage?.TriggerKind == "task:job").AsUserMessage!;
        Assert.Equal("guidance", admitted.DeliveryMode);
        Assert.Equal("Build job finished", admitted.Text);
        Assert.Single(harness.Client.Notifications);
    }

    [Fact]
    public async Task CustomBackgroundTaskEnding_JoinsRunningTurnAsGuidance()
    {
        await using var harness = await CreateHarnessAsync();
        harness.Client.HoldFirstRequest();
        var turn = harness.RunUserTurnAsync("work");
        await harness.Client.FirstRequestStarted.WaitAsync(TimeSpan.FromSeconds(10));

        await harness.Service.NotifyBackgroundTaskEndedAsync(new BackgroundTaskEnding
        {
            TaskId = "job_running_1",
            Kind = "job",
            OwnerThreadId = harness.ThreadId,
            Label = "Compile",
            Status = BackgroundTaskStatus.Failed,
            KindStatus = "failed",
            Summary = "Compilation failed."
        });
        harness.Client.ReleaseFirstRequest();
        await turn;

        var thread = await harness.Service.GetThreadAsync(harness.ThreadId);
        var only = Assert.Single(thread.Turns);
        var guidance = Assert.Single(only.Items, item => item.AsUserMessage?.TriggerRefId == "job_running_1").AsUserMessage!;
        Assert.Equal("task:job", guidance.TriggerKind);
        Assert.Equal("guidance", guidance.DeliveryMode);
        Assert.Contains("job_running_1", Assert.Single(harness.Client.Notifications));
        Assert.Empty(thread.QueuedInputs);
    }

    [Fact]
    public async Task BackgroundTaskRegistry_RejectsThreadScopedKindsIsolatesRunningQueryFailuresAndDoesNotFallBackToAgentForReservedWorkflowPrefix()
    {
        var registry = new ContributionRegistry();
        var customKind = new FakeCustomTaskKind();
        Assert.Throws<InvalidOperationException>(() =>
            registry.Add<IBackgroundTaskKind>(customKind, ContributionOptions.ForThread("thread-1")));

        using var failing = registry.Add<IBackgroundTaskKind>(new ThrowingRunningQueryTaskKind());
        using var healthy = registry.Add<IBackgroundTaskKind>(customKind);
        await using var harness = await CreateHarnessAsync(contributions: registry);

        customKind.AddRunning(harness.ThreadId, "job_alive", "Build bundle");
        Assert.True(harness.Service.HasBackgroundWork(harness.ThreadId));

        var agentKind = new FakeAgentFallbackTaskKind();
        var taskRegistry = new BackgroundTaskRegistry([agentKind], registry);
        var caller = new BackgroundTaskCaller(new SessionThread { Id = harness.ThreadId }, harness.ThreadId);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => taskRegistry.FindAsync(caller, "run_worker"));
        Assert.Equal(0, agentKind.FindCalls);
    }

    [Fact]
    public async Task CustomBackgroundTaskKind_ListCustomAndStopCustom_IsolatesFailuresExcludesBuiltInsAndUsesUserStopOrigin()
    {
        var registry = new ContributionRegistry();
        var customKind = new FakeCustomTaskKind();
        using var failing = registry.Add<IBackgroundTaskKind>(new ThrowingListTaskKind());
        using var healthy = registry.Add<IBackgroundTaskKind>(customKind);
        await using var harness = await CreateHarnessAsync(contributions: registry);

        var signals = new List<(string ThreadId, SessionThreadRuntimeSignal Signal)>();
        harness.Service.ThreadRuntimeSignalForBroadcast = (threadId, signal, _) => signals.Add((threadId, signal));

        var running = customKind.AddRunning(harness.ThreadId, "job_running", "Build bundle");
        customKind.AddCompleted(harness.ThreadId, "job_done", "Old build");

        var activeOnly = await harness.Service.ListCustomBackgroundTasksAsync(harness.ThreadId);
        var only = Assert.Single(activeOnly);
        Assert.Equal(running.TaskId, only.Task.TaskId);
        Assert.Equal("Job", only.DisplayName);

        var allCustom = await harness.Service.ListCustomBackgroundTasksAsync(harness.ThreadId, runningOnly: false);
        Assert.Equal(2, allCustom.Count);

        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            harness.Service.StopCustomBackgroundTaskAsync(harness.ThreadId, "term_0123456789ab"));
        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            harness.Service.StopCustomBackgroundTaskAsync(harness.ThreadId, "/root/worker"));

        var stopped = await harness.Service.StopCustomBackgroundTaskAsync(harness.ThreadId, running.TaskId);
        Assert.Equal("Job", stopped.DisplayName);
        Assert.Equal(BackgroundTaskStatus.Stopped, stopped.Task.Status);
        Assert.True(BackgroundTaskLatch.IsUserStop(stopped.Task.Status, running.Latch));
        Assert.Contains(signals, item => item.ThreadId == harness.ThreadId && item.Signal == SessionThreadRuntimeSignal.BackgroundWorkChanged);
        Assert.Empty(await harness.Service.ListCustomBackgroundTasksAsync(harness.ThreadId));
    }

    [Fact]
    public async Task CustomBackgroundTaskKind_IsolatesPluginCancellationAndLeavesStoppingUnsettled()
    {
        var registry = new ContributionRegistry();
        var customKind = new FakeCustomTaskKind();
        var cancellingKind = new CancellingListTaskKind();
        var stoppingKind = new SlowStoppingTaskKind();
        using var h1 = registry.Add<IBackgroundTaskKind>(cancellingKind);
        using var h2 = registry.Add<IBackgroundTaskKind>(customKind);
        using var h3 = registry.Add<IBackgroundTaskKind>(stoppingKind);
        await using var harness = await CreateHarnessAsync(contributions: registry);

        var healthy = customKind.AddRunning(harness.ThreadId, "job_ok", "Build bundle");
        var listed = await harness.Service.ListCustomBackgroundTasksAsync(harness.ThreadId);
        Assert.Equal(healthy.TaskId, Assert.Single(listed).Task.TaskId);

        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            harness.Service.ListCustomBackgroundTasksAsync(harness.ThreadId, ct: cancelled.Token));

        var slow = stoppingKind.AddRunning(harness.ThreadId, "slow_1", "Slow job");
        var stopped = await harness.Service.StopCustomBackgroundTaskAsync(harness.ThreadId, slow.TaskId);
        Assert.Equal(BackgroundTaskStatus.Stopping, stopped.Task.Status);
        Assert.False(slow.Latch!.Notified);
        Assert.True(slow.Latch.TryClaimNotification());
    }

    private sealed class CancellingListTaskKind : IBackgroundTaskKind
    {
        public string Kind => "cancelling_list";

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult<BackgroundTask?>(null);

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            throw new OperationCanceledException("plugin unloading");

        public Task StopAsync(BackgroundTask task, CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class SlowStoppingTaskKind : IBackgroundTaskKind
    {
        private readonly Dictionary<string, BackgroundTask> _tasks = new(StringComparer.Ordinal);

        public string Kind => "slow";

        public string? TaskIdPrefix => "slow_";

        public BackgroundTask AddRunning(string threadId, string taskId, string label)
        {
            var task = new BackgroundTask
            {
                TaskId = taskId,
                Kind = Kind,
                OwnerThreadId = threadId,
                Label = label,
                Status = BackgroundTaskStatus.Running,
                Latch = new BackgroundTaskLatch()
            };
            _tasks[taskId] = task;
            return task;
        }

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult(_tasks.TryGetValue(taskId, out var task) && task.OwnerThreadId == caller.Thread.Id ? task : null);

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BackgroundTask>>([]);

        public Task StopAsync(BackgroundTask task, CancellationToken ct)
        {
            if (_tasks.TryGetValue(task.TaskId, out var current))
                _tasks[task.TaskId] = current with { Status = BackgroundTaskStatus.Stopping };
            return Task.CompletedTask;
        }
    }

    private sealed class ThrowingListTaskKind : IBackgroundTaskKind
    {
        public string Kind => "broken_list";

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult<BackgroundTask?>(null);

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            throw new InvalidOperationException("list failed");

        public Task StopAsync(BackgroundTask task, CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class ThrowingRunningQueryTaskKind : IBackgroundTaskKind
    {
        public string Kind => "broken";

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult<BackgroundTask?>(null);

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BackgroundTask>>([]);

        public Task StopAsync(BackgroundTask task, CancellationToken ct) => Task.CompletedTask;

        public IEnumerable<string> RunningOwnerThreadIds() => throw new InvalidOperationException("boom");
    }

    private sealed class FakeAgentFallbackTaskKind : IBackgroundTaskKind
    {
        public int FindCalls { get; private set; }

        public string Kind => BackgroundTaskKinds.Agent;

        public bool CanHandleTaskId(string taskId) => true;

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct)
        {
            FindCalls++;
            return Task.FromResult<BackgroundTask?>(new BackgroundTask
            {
                TaskId = taskId,
                Kind = Kind,
                OwnerThreadId = caller.Thread.Id,
                Status = BackgroundTaskStatus.Running
            });
        }

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BackgroundTask>>([]);

        public Task StopAsync(BackgroundTask task, CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class FakeCustomTaskKind : IBackgroundTaskKind
    {
        private readonly Dictionary<string, BackgroundTask> _tasks = new(StringComparer.Ordinal);

        public string Kind => "job";

        public string DisplayName => "Job";

        public string? TaskIdPrefix => "job_";

        public BackgroundTask AddRunning(string threadId, string taskId, string label)
        {
            var task = new BackgroundTask
            {
                TaskId = taskId,
                Kind = Kind,
                OwnerThreadId = threadId,
                Label = label,
                Status = BackgroundTaskStatus.Running,
                KindStatus = "running",
                StartedAt = DateTimeOffset.UtcNow,
                Latch = new BackgroundTaskLatch()
            };
            _tasks[taskId] = task;
            return task;
        }

        public BackgroundTask AddCompleted(string threadId, string taskId, string label)
        {
            var task = new BackgroundTask
            {
                TaskId = taskId,
                Kind = Kind,
                OwnerThreadId = threadId,
                Label = label,
                Status = BackgroundTaskStatus.Completed,
                KindStatus = "completed",
                StartedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
                EndedAt = DateTimeOffset.UtcNow
            };
            _tasks[taskId] = task;
            return task;
        }

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult(_tasks.TryGetValue(taskId, out var task) && task.OwnerThreadId == caller.Thread.Id ? task : null);

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BackgroundTask>>(
                _tasks.Values.Where(task => task.OwnerThreadId == caller.Thread.Id).ToArray());

        public Task StopAsync(BackgroundTask task, CancellationToken ct)
        {
            if (_tasks.TryGetValue(task.TaskId, out var current))
            {
                _tasks[task.TaskId] = current with
                {
                    Status = BackgroundTaskStatus.Stopped,
                    KindStatus = "cancelled",
                    EndedAt = DateTimeOffset.UtcNow
                };
            }
            return Task.CompletedTask;
        }

        public IEnumerable<string> RunningOwnerThreadIds() =>
            _tasks.Values.Where(static task => task.Status == BackgroundTaskStatus.Running).Select(static task => task.OwnerThreadId);
    }
}
