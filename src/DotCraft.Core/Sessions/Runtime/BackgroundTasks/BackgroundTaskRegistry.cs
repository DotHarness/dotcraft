using DotCraft.Contributions;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed class BackgroundTaskRegistry
{
    internal const string ModelStopOrigin = "model";
    internal const string UserStopOrigin = "user";
    private static readonly TimeSpan StopWait = TimeSpan.FromSeconds(10);

    private readonly IReadOnlyList<IBackgroundTaskKind> _builtInKinds;
    private readonly IContributionView? _contributions;
    private readonly ILogger? _logger;
    private readonly Lock _snapshotLock = new();
    private long _cachedRevision = -1;
    private KindSnapshot _cachedSnapshot;

    public BackgroundTaskRegistry(
        IEnumerable<IBackgroundTaskKind> kinds,
        IContributionView? contributions = null,
        ILogger? logger = null)
    {
        _builtInKinds = kinds.ToArray();
        _contributions = contributions;
        _logger = logger;
        _cachedSnapshot = BuildSnapshot(_builtInKinds, []);
    }

    public string ResolveKind(string taskId)
    {
        var snapshot = CurrentSnapshot();
        foreach (var kind in snapshot.NonAgentKinds)
        {
            if (kind.CanHandleTaskId(taskId))
                return kind.Kind;
        }
        return BackgroundTaskKinds.Of(taskId);
    }

    public string? GetDisplayName(string kind) =>
        CurrentSnapshot().ByKind.TryGetValue(kind, out var resolved)
            ? resolved.DisplayName
            : null;

    public async Task<BackgroundTask> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct = default) =>
        (await FindWithKindAsync(caller, taskId, ct).ConfigureAwait(false)).Task;

    private async Task<(IBackgroundTaskKind Kind, BackgroundTask Task)> FindWithKindAsync(
        BackgroundTaskCaller caller,
        string taskId,
        CancellationToken ct)
    {
        var id = taskId?.Trim();
        if (string.IsNullOrEmpty(id))
            throw new ArgumentException("taskId is required.", nameof(taskId));
        var snapshot = CurrentSnapshot();
        var claimed = false;
        foreach (var kind in snapshot.NonAgentKinds)
        {
            if (!kind.CanHandleTaskId(id))
                continue;
            claimed = true;
            if (await kind.FindAsync(caller, id, ct).ConfigureAwait(false) is { } found)
                return (kind, found);
        }
        if (!claimed
            && BackgroundTaskKinds.Of(id) == BackgroundTaskKinds.Agent
            && snapshot.AgentKind is { } agentKind)
        {
            if (await agentKind.FindAsync(caller, id, ct).ConfigureAwait(false) is { } agentTask)
                return (agentKind, agentTask);
        }
        throw new KeyNotFoundException($"'{id}' matches no background task you own.");
    }

    public async Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct = default)
    {
        var tasks = new List<BackgroundTask>();
        foreach (var kind in CurrentSnapshot().AllKinds)
            tasks.AddRange(await kind.ListAsync(caller, ct).ConfigureAwait(false));
        return tasks
            .OrderByDescending(static task => task.StartedAt ?? DateTimeOffset.MinValue)
            .ThenBy(static task => task.TaskId, StringComparer.Ordinal)
            .ToArray();
    }

    public async Task<IReadOnlyList<CustomBackgroundTask>> ListCustomAsync(
        BackgroundTaskCaller caller,
        bool runningOnly = true,
        CancellationToken ct = default)
    {
        var tasks = new List<CustomBackgroundTask>();
        foreach (var kind in CurrentSnapshot().CustomKinds)
        {
            IReadOnlyList<BackgroundTask> listed;
            try
            {
                listed = await kind.ListAsync(caller, ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                _logger?.LogWarning(ex, "Background task kind '{Kind}' failed while listing tasks.", kind.Kind);
                continue;
            }
            foreach (var task in listed)
            {
                if (runningOnly && task.Status is not (BackgroundTaskStatus.Running or BackgroundTaskStatus.Stopping))
                    continue;
                tasks.Add(new CustomBackgroundTask(task, kind.DisplayName));
            }
        }
        return tasks
            .OrderByDescending(static entry => entry.Task.StartedAt ?? DateTimeOffset.MinValue)
            .ThenBy(static entry => entry.Task.TaskId, StringComparer.Ordinal)
            .ToArray();
    }

    public IEnumerable<string> RunningOwnerThreadIds()
    {
        foreach (var kind in CurrentSnapshot().AllKinds)
        {
            IReadOnlyList<string> owners;
            try
            {
                owners = kind.RunningOwnerThreadIds().ToArray();
            }
            catch (Exception ex)
            {
                _logger?.LogWarning(ex, "Background task kind '{Kind}' failed while querying running owner threads.", kind.Kind);
                continue;
            }
            foreach (var ownerId in owners)
                yield return ownerId;
        }
    }

    /// <summary>
    /// Stops a task and waits a bounded time for it to settle. A task that settles is reported with its
    /// final status and owes no notification; one that does not is reported as <c>stopping</c> and notifies when it ends.
    /// </summary>
    public async Task<BackgroundTask> StopAsync(
        BackgroundTaskCaller caller,
        string taskId,
        CancellationToken ct = default,
        string origin = ModelStopOrigin)
    {
        var (kind, task) = await FindWithKindAsync(caller, taskId, ct).ConfigureAwait(false);
        return await StopCoreAsync(kind, caller, task, ct, origin).ConfigureAwait(false);
    }

    public async Task<CustomBackgroundTask> StopCustomAsync(
        BackgroundTaskCaller caller,
        string taskId,
        CancellationToken ct = default,
        string origin = UserStopOrigin)
    {
        var id = taskId?.Trim();
        if (string.IsNullOrEmpty(id))
            throw new ArgumentException("taskId is required.", nameof(taskId));
        foreach (var kind in CurrentSnapshot().CustomKinds)
        {
            if (!kind.CanHandleTaskId(id))
                continue;
            if (await kind.FindAsync(caller, id, ct).ConfigureAwait(false) is { } found)
            {
                var stopped = await StopCoreAsync(kind, caller, found, ct, origin).ConfigureAwait(false);
                return new CustomBackgroundTask(stopped, kind.DisplayName);
            }
        }
        throw new KeyNotFoundException($"'{id}' matches no custom background task you own.");
    }

    private static async Task<BackgroundTask> StopCoreAsync(
        IBackgroundTaskKind kind,
        BackgroundTaskCaller caller,
        BackgroundTask task,
        CancellationToken ct,
        string origin)
    {
        var latch = task.Latch;
        latch?.BeginStop(origin);
        try
        {
            await kind.StopAsync(task, ct).WaitAsync(StopWait, ct).ConfigureAwait(false);
        }
        catch (TimeoutException)
        {
        }
        catch
        {
            latch?.EndStop(settled: false);
            throw;
        }

        var current = await ReadAsync(kind, caller, task).ConfigureAwait(false);
        var settled = current.Status is not (BackgroundTaskStatus.Running or BackgroundTaskStatus.Stopping);
        if (latch != null && latch.EndStop(settled) && !settled)
        {
            current = await ReadAsync(kind, caller, task).ConfigureAwait(false);
            settled = true;
        }
        return settled ? current : current with { Status = BackgroundTaskStatus.Stopping };
    }

    private KindSnapshot CurrentSnapshot()
    {
        if (_contributions is null)
            return _cachedSnapshot;
        var revision = _contributions.GetRevision<IBackgroundTaskKind>();
        lock (_snapshotLock)
        {
            if (revision != _cachedRevision)
            {
                _cachedSnapshot = BuildSnapshot(_builtInKinds, _contributions.Resolve<IBackgroundTaskKind>());
                _cachedRevision = revision;
            }
            return _cachedSnapshot;
        }
    }

    private static KindSnapshot BuildSnapshot(
        IReadOnlyList<IBackgroundTaskKind> builtIns,
        IReadOnlyList<IBackgroundTaskKind> contributed)
    {
        var byKind = new Dictionary<string, IBackgroundTaskKind>(StringComparer.Ordinal);
        foreach (var kind in builtIns)
            byKind[kind.Kind] = kind;
        foreach (var kind in contributed)
        {
            if (!BackgroundTaskKinds.IsValidCustomKind(kind.Kind))
                continue;
            byKind.TryAdd(kind.Kind, kind);
        }
        var all = byKind.Values.ToArray();
        byKind.TryGetValue(BackgroundTaskKinds.Agent, out var agentKind);
        var nonAgent = all.Where(static k => !string.Equals(k.Kind, BackgroundTaskKinds.Agent, StringComparison.Ordinal)).ToArray();
        var custom = all.Where(static k => BackgroundTaskKinds.IsValidCustomKind(k.Kind)).ToArray();
        return new KindSnapshot(byKind, all, nonAgent, custom, agentKind);
    }

    private static async Task<BackgroundTask> ReadAsync(IBackgroundTaskKind kind, BackgroundTaskCaller caller, BackgroundTask task) =>
        await kind.FindAsync(caller, task.TaskId, CancellationToken.None).ConfigureAwait(false) ?? task;

    private sealed record KindSnapshot(
        Dictionary<string, IBackgroundTaskKind> ByKind,
        IBackgroundTaskKind[] AllKinds,
        IBackgroundTaskKind[] NonAgentKinds,
        IBackgroundTaskKind[] CustomKinds,
        IBackgroundTaskKind? AgentKind);
}
