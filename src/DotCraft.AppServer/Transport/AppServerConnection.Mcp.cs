using DotCraft.Mcp;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public sealed partial class AppServerConnection
{
    private readonly Dictionary<string, List<Contract.McpServerStartupStatusUpdatedNotification>> _openingMcp = [];

    internal IDisposable? BufferMcpUntilSubscribed(string threadId, IAppServerTransport transport)
    {
        lock (_openingMcp)
        {
            if (HasSubscription(threadId) || !_openingMcp.TryAdd(threadId, []))
                return null;
            return new PendingStartup(this, threadId, transport);
        }
    }

    private sealed class PendingStartup(AppServerConnection connection, string threadId, IAppServerTransport transport) : IDisposable
    {
        public void Dispose()
        {
            lock (connection._openingMcp)
            {
                if (!connection._openingMcp.Remove(threadId, out var pending) || !connection.HasSubscription(threadId))
                    return;
                foreach (var update in pending)
                    connection.QueueThreadNotification(transport, Contract.AppServerMethodNames.McpServerStartupStatusUpdated, update);
            }
        }
    }

    public void QueueMcpStatus(IAppServerTransport transport, string? threadId, McpServerStatusSnapshot server)
    {
        const string method = Contract.AppServerMethodNames.McpServerStartupStatusUpdated;
        if (server.StartupState == "idle" || IsClosed || !ShouldSendNotification(method))
            return;

        lock (_openingMcp)
        {
            List<Contract.McpServerStartupStatusUpdatedNotification>? pending = null;
            if (threadId != null && !_openingMcp.TryGetValue(threadId, out pending) && !HasSubscription(threadId))
                return;

            var update = new Contract.McpServerStartupStatusUpdatedNotification
            {
                ThreadId = threadId,
                Name = server.Name,
                Status = server.StartupState switch
                {
                    "ready" => "ready",
                    "starting" => "starting",
                    "disabled" => "cancelled",
                    _ => "failed"
                },
                DurationMs = server.StartupDurationMs,
                Origin = McpContractMapper.ToContract(server.Origin),
                Error = server.LastError,
                FailureReason = server.FailureReason,
                Transport = server.Transport,
                AuthStatus = server.AuthStatus
            };
            if (pending != null)
                pending.Add(update);
            else
                QueueThreadNotification(transport, method, update);
        }
    }
}
