namespace DotCraft.Protocol.AppServer;

public static partial class AppServerRpc
{
    private static string[] SourceControlReviewErrors => [.. CommonErrors, "GitCommandFailed", "Timeout"];

    public static readonly RpcRequest<SourceControlReviewSummaryParams, SourceControlReviewSummaryResult> SourceControlReviewSummary =
        new("sourceControl/review/summary", RpcDirection.ClientToServer, "1", Spec, scope: "thread", capability: "sourceControlManagement", errors: SourceControlReviewErrors);

    public static readonly RpcRequest<SourceControlReviewDiffParams, SourceControlReviewDiffResult> SourceControlReviewDiff =
        new("sourceControl/review/diff", RpcDirection.ClientToServer, "1", Spec, scope: "thread", capability: "sourceControlManagement", errors: SourceControlReviewErrors);

    public static readonly RpcRequest<SourceControlReviewWatchParams, SourceControlReviewWatchResult> SourceControlReviewWatch =
        new("sourceControl/review/watch", RpcDirection.ClientToServer, "1", Spec, scope: "connection", capability: "sourceControlManagement", errors: SourceControlReviewErrors);

    public static readonly RpcRequest<SourceControlReviewUnwatchParams, RpcEmpty> SourceControlReviewUnwatch =
        new("sourceControl/review/unwatch", RpcDirection.ClientToServer, "1", Spec, scope: "connection", capability: "sourceControlManagement", errors: CommonErrors);

    public static readonly RpcNotification<SourceControlReviewChangedNotification> SourceControlReviewChanged =
        new("sourceControl/review/changed", RpcDirection.ServerToClient, "1", Spec, scope: "connection", capability: "sourceControlManagement", notificationOptOut: true);
}
