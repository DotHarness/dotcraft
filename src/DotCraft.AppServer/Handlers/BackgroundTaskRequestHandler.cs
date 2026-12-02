using DotCraft.Sessions;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed class BackgroundTaskRequestHandler(ISessionService sessionService) : IAppServerDomainHandler
{
    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Contract.AppServerRpc.BackgroundTaskList, HandleListAsync);
        table.Map(Contract.AppServerRpc.BackgroundTaskStop, HandleStopAsync);
    }

    private async Task<AppServerTypedResult<Contract.BackgroundTaskListResult>> HandleListAsync(
        AppServerTypedRequest<Contract.BackgroundTaskListParams> request,
        CancellationToken ct)
    {
        var threadId = RequireNonEmpty(request.Params.ThreadId, "threadId");
        var runningOnly = request.Params.RunningOnly ?? true;
        var tasks = await sessionService.ListCustomBackgroundTasksAsync(threadId, runningOnly, ct).ConfigureAwait(false);
        return AppServerTypedResult<Contract.BackgroundTaskListResult>.FromResult(new Contract.BackgroundTaskListResult
        {
            Tasks = tasks.Select(ToContract).ToArray()
        });
    }

    private async Task<AppServerTypedResult<Contract.BackgroundTaskStopResult>> HandleStopAsync(
        AppServerTypedRequest<Contract.BackgroundTaskStopParams> request,
        CancellationToken ct)
    {
        var threadId = RequireNonEmpty(request.Params.ThreadId, "threadId");
        var taskId = RequireNonEmpty(request.Params.TaskId, "taskId");
        var stopped = await sessionService.StopCustomBackgroundTaskAsync(threadId, taskId, ct).ConfigureAwait(false);
        return AppServerTypedResult<Contract.BackgroundTaskStopResult>.FromResult(new Contract.BackgroundTaskStopResult
        {
            Task = ToContract(stopped)
        });
    }

    private static string RequireNonEmpty(string? value, string name)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed))
            throw AppServerErrors.InvalidParams($"Parameter '{name}' is required.");
        return trimmed;
    }

    private static Contract.BackgroundTaskSummary ToContract(CustomBackgroundTask entry)
    {
        var task = entry.Task;
        return new Contract.BackgroundTaskSummary
        {
            TaskId = task.TaskId,
            Kind = task.Kind,
            DisplayName = entry.DisplayName,
            OwnerThreadId = task.OwnerThreadId,
            Label = task.Label,
            Status = task.Status,
            KindStatus = task.KindStatus,
            TurnId = task.TurnId,
            CallId = task.CallId,
            StartedAt = task.StartedAt
        };
    }
}
