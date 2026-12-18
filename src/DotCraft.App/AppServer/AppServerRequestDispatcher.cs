using Microsoft.Extensions.Logging;

namespace DotCraft.AppServer;

internal static class AppServerRequestDispatcher
{
    internal static Task RunAsync(
        IAppServerTransport transport,
        AppServerConnection connection,
        AppServerRequestHandler handler,
        ILogger logger,
        CancellationToken ct) =>
        AppServerConnectionRunner.RunAsync(transport, connection, handler, logger, ct);

    internal static Task ProcessRequestAsync(
        IAppServerTransport transport,
        AppServerRequestHandler handler,
        AppServerConnection connection,
        AppServerIncomingMessage msg,
        ILogger logger,
        CancellationToken ct) =>
        AppServerConnectionRunner.ProcessRequestAsync(transport, handler, connection, msg, logger, ct);
}
