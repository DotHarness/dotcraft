namespace DotCraft.Protocol.AppServer;

public static partial class AppServerRpc
{
    private const string TranscriptionSpec = "specs/protocols/transcription.md";

    private static string[] TranscriptionErrors =>
    [
        .. CommonErrors,
        "authRequired",
        "usageLimit",
        "networkError",
        "transcriptionFailed",
        "notSupported"
    ];

    public static readonly RpcRequest<TranscriptionCreateParams, TranscriptionResult> TranscriptionCreate =
        new("transcription/create", RpcDirection.ClientToServer, "1", TranscriptionSpec, scope: "connection", capability: "transcription", errors: TranscriptionErrors);

    public static readonly RpcRequest<TranscriptionStreamStartParams, TranscriptionStreamStartResult> TranscriptionStreamStart =
        new("transcription/stream/start", RpcDirection.ClientToServer, "1", TranscriptionSpec, scope: "connection", capability: "transcription", errors: TranscriptionErrors);

    public static readonly RpcNotification<TranscriptionStreamAppendNotification> TranscriptionStreamAppend =
        new("transcription/stream/append", RpcDirection.ClientToServer, "1", TranscriptionSpec, scope: "connection", capability: "transcription");

    public static readonly RpcRequest<TranscriptionStreamParams, TranscriptionResult> TranscriptionStreamFinish =
        new("transcription/stream/finish", RpcDirection.ClientToServer, "1", TranscriptionSpec, scope: "connection", capability: "transcription", errors: TranscriptionErrors);

    public static readonly RpcRequest<TranscriptionStreamParams, RpcEmpty> TranscriptionStreamCancel =
        new("transcription/stream/cancel", RpcDirection.ClientToServer, "1", TranscriptionSpec, scope: "connection", capability: "transcription", errors: CommonErrors);

    public static readonly RpcNotification<TranscriptionStreamUpdatedNotification> TranscriptionStreamUpdated =
        new("transcription/stream/updated", RpcDirection.ServerToClient, "1", TranscriptionSpec, scope: "connection", capability: "transcription");

    public static readonly RpcNotification<TranscriptionStreamStopRequestedNotification> TranscriptionStreamStopRequested =
        new("transcription/stream/stopRequested", RpcDirection.ServerToClient, "1", TranscriptionSpec, scope: "connection", capability: "transcription");
}
