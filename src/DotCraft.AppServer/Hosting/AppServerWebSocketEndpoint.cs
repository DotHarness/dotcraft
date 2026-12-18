using DotCraft.Commands.Core;
using DotCraft.Sessions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace DotCraft.AppServer;

public sealed class AppServerWebSocketSessionContext
{
    public required ISessionService SessionService { get; init; }

    public IAppServerChannelListContributor? ChannelListContributor { get; init; }

    public AppServerConnectionServices? Services { get; init; }

    public bool AllowThreadComposition { get; init; }

    public Action<IAppServerTransport, AppServerConnection>? OnConnected { get; init; }

    public Action<IAppServerTransport, AppServerConnection>? OnDisconnected { get; init; }
}

public static class AppServerWebSocketEndpoint
{
    private static readonly IAppServerChannelListContributor EmptyChannelListContributor =
        new NullChannelListContributor();

    public static async Task HandleAsync(
        HttpContext httpContext,
        IAppServerConnectionAuthenticator authenticator,
        Func<AppServerConnectionPrincipal, HttpContext, CancellationToken, ValueTask<AppServerWebSocketSessionContext?>> sessionFactory,
        ILogger logger,
        CancellationToken hostCancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        ArgumentNullException.ThrowIfNull(authenticator);
        ArgumentNullException.ThrowIfNull(sessionFactory);
        ArgumentNullException.ThrowIfNull(logger);

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(
            httpContext.RequestAborted,
            hostCancellationToken);
        var ct = linkedCts.Token;

        var auth = await authenticator.AuthenticateAsync(httpContext, ct);
        if (!auth.Succeeded)
        {
            httpContext.Response.StatusCode = auth.FailureStatusCode;
            if (!string.IsNullOrEmpty(auth.FailureMessage))
                await httpContext.Response.WriteAsync(auth.FailureMessage, ct);
            return;
        }

        if (!httpContext.WebSockets.IsWebSocketRequest)
        {
            httpContext.Response.StatusCode = StatusCodes.Status400BadRequest;
            await httpContext.Response.WriteAsync("WebSocket upgrade required", ct);
            return;
        }

        var sessionContext = await sessionFactory(auth.Principal, httpContext, ct);
        if (sessionContext is null)
        {
            httpContext.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }

        using var socket = await httpContext.WebSockets.AcceptWebSocketAsync();
        var connection = new AppServerConnection
        {
            AllowThreadComposition = sessionContext.AllowThreadComposition,
            Principal = auth.Principal
        };

        await using var transport = new WebSocketTransport(socket, logger, connection.ConnectionId);
        var services = EnsureCommandRegistry(sessionContext.Services);
        var handler = new AppServerRequestHandler(
            sessionContext.SessionService,
            connection,
            transport,
            sessionContext.ChannelListContributor ?? EmptyChannelListContributor,
            services);

        transport.Start();
        var connected = false;
        try
        {
            sessionContext.OnConnected?.Invoke(transport, connection);
            connected = true;
            services.ThreadSubscribers?.Register(transport, connection);
            await AppServerConnectionRunner.RunAsync(transport, connection, handler, logger, ct);
        }
        finally
        {
            if (!connection.IsClosed)
                connection.MarkClosed();
            try
            {
                await AppServerConnectionRunner.ReleaseConnectionCapabilitiesAsync(
                    transport,
                    connection,
                    services,
                    sessionContext.SessionService as IThreadAgentRefreshService,
                    logger);
            }
            finally
            {
                if (connected)
                    sessionContext.OnDisconnected?.Invoke(transport, connection);
            }
        }
    }

    private static AppServerConnectionServices EnsureCommandRegistry(AppServerConnectionServices? services)
    {
        if (services is null)
            return new AppServerConnectionServices { CommandRegistry = new CommandRegistry() };

        if (services.CommandRegistry is not null || !string.IsNullOrWhiteSpace(services.WorkspaceCraftPath))
            return services;

        return services with { CommandRegistry = new CommandRegistry() };
    }

    private sealed class NullChannelListContributor : IAppServerChannelListContributor
    {
        public void AppendBaseChannels(List<ChannelDescriptor> channels, HashSet<string> seen) { }
    }
}
