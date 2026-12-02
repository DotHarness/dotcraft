using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using DotCraft.Tools;
using DotCraft.Tools.BackgroundTerminals;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private readonly ConcurrentDictionary<string, BackgroundTaskLatch> _terminalStopLatches = new(StringComparer.Ordinal);
    private BackgroundTaskRegistry? _backgroundTasks;

    internal BackgroundTaskRegistry BackgroundTasks =>
        LazyInitializer.EnsureInitialized(ref _backgroundTasks, () => new BackgroundTaskRegistry(
            [new ShellTaskKind(this), new SubAgentTaskKind(this), .. backgroundTaskKinds ?? []],
            AgentFactory.RuntimeContext.Contributions,
            logger));

    internal Task<BackgroundTask> StopBackgroundTaskAsync(SubAgentSessionContext context, string taskId, CancellationToken ct) =>
        BackgroundTasks.StopAsync(new BackgroundTaskCaller(context.ParentThread, context.RootThreadId), taskId, ct);

    public async Task<IReadOnlyList<BackgroundTask>> ListBackgroundTasksAsync(string threadId, CancellationToken ct = default) =>
        await BackgroundTasks.ListAsync(await UserTaskCallerAsync(threadId, ct).ConfigureAwait(false), ct).ConfigureAwait(false);

    /// <inheritdoc/>
    public async Task<BackgroundTask> StopBackgroundTaskAsync(string threadId, string taskId, CancellationToken ct = default) =>
        await BackgroundTasks.StopAsync(
            await UserTaskCallerAsync(threadId, ct).ConfigureAwait(false),
            taskId,
            ct,
            BackgroundTaskRegistry.UserStopOrigin).ConfigureAwait(false);

    public async Task<IReadOnlyList<CustomBackgroundTask>> ListCustomBackgroundTasksAsync(
        string threadId,
        bool runningOnly = true,
        CancellationToken ct = default) =>
        await BackgroundTasks.ListCustomAsync(
            await UserTaskCallerAsync(threadId, ct).ConfigureAwait(false),
            runningOnly,
            ct).ConfigureAwait(false);

    public async Task<CustomBackgroundTask> StopCustomBackgroundTaskAsync(string threadId, string taskId, CancellationToken ct = default)
    {
        var stopped = await BackgroundTasks.StopCustomAsync(
            await UserTaskCallerAsync(threadId, ct).ConfigureAwait(false),
            taskId,
            ct,
            BackgroundTaskRegistry.UserStopOrigin).ConfigureAwait(false);
        PublishBackgroundWorkChanged(threadId);
        return stopped;
    }

    public bool HasBackgroundWork(string threadId) =>
        BackgroundTasks.RunningOwnerThreadIds()
            .Any(ownerId => SelfAndAncestors(ownerId).Contains(threadId, StringComparer.Ordinal));

    public void PublishBackgroundWorkChanged(string ownerThreadId)
    {
        foreach (var threadId in SelfAndAncestors(ownerThreadId))
            ThreadRuntimeSignalForBroadcast?.Invoke(threadId, SessionThreadRuntimeSignal.BackgroundWorkChanged, null);
    }

    public void PublishAllLoadedBackgroundWorkChanged()
    {
        foreach (var runtime in _runtimeRegistry.Values)
            ThreadRuntimeSignalForBroadcast?.Invoke(runtime.Thread.Id, SessionThreadRuntimeSignal.BackgroundWorkChanged, null);
    }

    private IEnumerable<string> SelfAndAncestors(string threadId)
    {
        for (var id = threadId; !string.IsNullOrEmpty(id); id = TryGetLoadedThread(id)?.Source.SubAgent?.ParentThreadId)
            yield return id;
    }

    private async Task<BackgroundTaskCaller> UserTaskCallerAsync(string threadId, CancellationToken ct)
    {
        var thread = await GetOrLoadThreadAsync(threadId, ct).ConfigureAwait(false);
        return new BackgroundTaskCaller(thread, thread.Source.SubAgent?.RootThreadId ?? thread.Id);
    }

    private const string TaskPresentationId = "core.task";
    private const string TaskKindPresentationOption = "kind";

    private string? ResolveTaskPresentationKind(ToolPresentationDescriptor? presentation, JsonObject? arguments) =>
        presentation?.Id.Value == TaskPresentationId
        && arguments?["taskId"] is JsonValue value
        && value.TryGetValue<string>(out var taskId)
        && !string.IsNullOrWhiteSpace(taskId)
            ? BackgroundTasks.ResolveKind(taskId.Trim())
            : null;

    private sealed class ShellTaskKind(SessionService owner) : IBackgroundTaskKind
    {
        public string Kind => BackgroundTaskKinds.Shell;

        public string DisplayName => "Background command";

        public string? TaskIdPrefix => "term_";

        public async Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct)
        {
            var terminal = FindRemote(caller.Thread.Id, taskId);
            if (terminal is null && owner.BackgroundTerminalService is { } terminals)
            {
                try
                {
                    terminal = await terminals.ReadAsync(taskId, maxOutputChars: 0, ct: ct).ConfigureAwait(false);
                }
                catch (KeyNotFoundException)
                {
                }
            }
            if (terminal is null || !string.Equals(terminal.ThreadId, caller.Thread.Id, StringComparison.Ordinal))
                return null;
            return ToTask(terminal);
        }

        public async Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct)
        {
            IReadOnlyList<BackgroundTerminalSnapshot> listed = owner.BackgroundTerminalService is { } terminals
                ? await terminals.ListAsync(caller.Thread.Id, ct).ConfigureAwait(false)
                : [];
            var remote = owner.AgentFactory.RemoteToolHostClient?.ListTerminals(caller.Thread.Id) ?? [];
            return listed.Concat(remote).Select(ToTask).ToArray();
        }

        public Task StopAsync(BackgroundTask task, CancellationToken ct) =>
            FindRemote(task.OwnerThreadId, task.TaskId) is not null
                ? owner.AgentFactory.RemoteToolHostClient!.StopTerminalAsync(task.OwnerThreadId, task.TaskId, ct).AsTask()
                : owner.BackgroundTerminalService!.StopAsync(task.TaskId, ct);

        private BackgroundTerminalSnapshot? FindRemote(string threadId, string taskId) =>
            owner.AgentFactory.RemoteToolHostClient?.ListTerminals(threadId)
                .FirstOrDefault(terminal => string.Equals(terminal.SessionId, taskId, StringComparison.Ordinal));

        private BackgroundTask ToTask(BackgroundTerminalSnapshot terminal) =>
            BackgroundTaskTools.ToTask(
                terminal,
                terminal.Status == BackgroundTerminalStatus.Running
                    ? owner._terminalStopLatches.GetOrAdd(terminal.SessionId, static _ => new BackgroundTaskLatch())
                    : null);
    }
}
