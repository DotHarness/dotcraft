namespace DotCraft.Protocol.AppServer;

public static partial class AppServerRpc
{
    public static readonly RpcRequest<BackgroundTaskListParams, BackgroundTaskListResult> BackgroundTaskList =
        new("backgroundTask/list", RpcDirection.ClientToServer, "1", Spec, scope: "thread", capability: "backgroundTasks", errors: CommonErrors);

    public static readonly RpcRequest<BackgroundTaskStopParams, BackgroundTaskStopResult> BackgroundTaskStop =
        new("backgroundTask/stop", RpcDirection.ClientToServer, "1", Spec, scope: "thread", capability: "backgroundTasks", errors: CommonErrors);

    public static readonly RpcNotification<BackgroundTaskChangedNotification> BackgroundTaskChanged =
        new("backgroundTask/changed", RpcDirection.ServerToClient, "1", Spec, scope: "thread", capability: "backgroundTasks", notificationOptOut: true);
}
