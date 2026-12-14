using DotCraft.Mcp;

namespace DotCraft.AppServer;

public sealed partial class AppServerHost
{
    private void OnRuntimeMcpStatusChanged(McpServerStatusChangedEventArgs args)
        => BroadcastMcpStatusChanged(args.Status);

    private void BroadcastMcpStatusChanged(McpServerStatusSnapshot server)
        => BroadcastMcpStatusChanged(server, null);

    private void BroadcastThreadMcpStatusChanged(string threadId, McpServerStatusSnapshot server)
        => BroadcastMcpStatusChanged(server, threadId);

    private void BroadcastMcpStatusChanged(McpServerStatusSnapshot server, string? threadId)
    {
        foreach (var (transport, connection) in _activeTransports)
            connection.QueueMcpStatus(transport, threadId, server);
    }
}
