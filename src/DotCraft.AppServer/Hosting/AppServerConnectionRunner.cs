using DotCraft.Context;
using DotCraft.GenerativeUi;
using DotCraft.Sessions;
using DotCraft.Visualizations;
using Microsoft.Extensions.Logging;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.AppServer;

public static class AppServerConnectionRunner
{
    public static async Task RunAsync(
        IAppServerTransport transport,
        AppServerConnection connection,
        AppServerRequestHandler handler,
        ILogger logger,
        CancellationToken ct)
    {
        using var connectionScope = logger.BeginScope(new Dictionary<string, object?>
        {
            ["ConnectionId"] = connection.ConnectionId,
            ["Transport"] = transport.GetType().Name
        });
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var msg = await transport.ReadMessageAsync(ct);
                if (msg == null)
                    break;

                if (msg.IsNotification)
                {
                    try
                    {
                        handler.HandleNotification(msg);
                    }
                    catch (AppServerException ex)
                    {
                        logger.LogDebug("Ignored an invalid {Method} notification: {ErrorCode}", msg.Method, ex.Code);
                    }
                    continue;
                }

                if (!msg.IsRequest)
                    continue;

                _ = Task.Run(async () =>
                {
                    if (connection.IsClosed)
                        return;
                    try
                    {
                        await ProcessRequestAsync(transport, handler, connection, msg, logger, ct);
                    }
                    catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
                    catch (Exception ex)
                    {
                        logger.LogError(ex, "AppServer request dispatch failed");
                    }
                }, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally
        {
            connection.MarkClosed();
        }
    }

    public static async Task ProcessRequestAsync(
        IAppServerTransport transport,
        AppServerRequestHandler handler,
        AppServerConnection connection,
        AppServerIncomingMessage msg,
        ILogger logger,
        CancellationToken ct)
    {
        using var requestScope = logger.BeginScope(new Dictionary<string, object?>
        {
            ["RequestMethod"] = msg.Method,
            ["RequestId"] = msg.Id?.ToString()
        });
        var previousTransport = AppServerRequestContext.CurrentTransport;
        var previousConnection = AppServerRequestContext.CurrentConnection;
        var previousMethod = AppServerRequestContext.CurrentMethod;
        var previousResponseWritten = AppServerRequestContext.CurrentResponseWritten;
        var previousCapabilities = SessionClientCapabilitiesScope.Current;
        var responseWritten = msg.Method is Methods.ThreadArchive or Methods.ThreadUnarchive
            ? new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)
            : null;
        AppServerRequestContext.CurrentResponseWritten = responseWritten?.Task;
        AppServerRequestContext.CurrentTransport = transport;
        AppServerRequestContext.CurrentConnection = connection;
        AppServerRequestContext.CurrentMethod = msg.Method;
        SessionClientCapabilitiesScope.Current = new SessionClientCapabilities(
            connection.SupportsCommandExecutionStreaming,
            connection.SupportsToolExecutionLifecycle);
        try
        {
            object? result;
            try
            {
                result = await handler.HandleRequestAsync(msg, ct);
            }
            catch (AppServerException ex)
            {
                if (ex.Code == AppServerErrors.InternalErrorCode)
                    logger.LogWarning(ex, "AppServer request failed with a protocol error");
                else
                    logger.LogDebug("AppServer request returned protocol error {ErrorCode}: {ErrorMessage}", ex.Code, ex.Message);
                await transport.WriteMessageAsync(AppServerRequestHandler.BuildErrorResponse(msg.Id, ex.ToError()), ct);
                return;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Unhandled AppServer request failure");
                var internalErr = AppServerErrors.InternalError(ex.Message).ToError();
                await transport.WriteMessageAsync(AppServerRequestHandler.BuildErrorResponse(msg.Id, internalErr), ct);
                return;
            }

            // A null result means the handler already wrote its response.
            if (result != null)
            {
                await transport.WriteMessageAsync(
                    AppServerRequestHandler.BuildResponse(msg.Id, result), ct);
            }
        }
        finally
        {
            responseWritten?.SetResult();
            AppServerRequestContext.CurrentResponseWritten = previousResponseWritten;
            AppServerRequestContext.CurrentTransport = previousTransport;
            AppServerRequestContext.CurrentConnection = previousConnection;
            AppServerRequestContext.CurrentMethod = previousMethod;
            SessionClientCapabilitiesScope.Current = previousCapabilities;
        }
    }

    public static Task ReleaseConnectionCapabilitiesAsync(
        IAppServerTransport transport,
        AppServerConnection connection,
        AppServerConnectionServices? services,
        IThreadAgentRefreshService? threadAgentRefreshService,
        ILogger logger) =>
        ReleaseConnectionCapabilitiesAsync(
            transport,
            connection,
            services?.WireAcpExtensionProxy,
            services?.WireRuntimeAdditionalContextProvider,
            services?.VisualizationRuntimeRegistry,
            services?.GenerativeUiRuntimeRegistry,
            services?.ContextPageManager,
            threadAgentRefreshService,
            logger);

    public static async Task ReleaseConnectionCapabilitiesAsync(
        IAppServerTransport transport,
        AppServerConnection connection,
        WireAcpExtensionProxy? wireAcpProxy,
        WireRuntimeAdditionalContextProvider? wireRuntimeAdditionalContextProvider,
        VisualizationRuntimeRegistry? visualizationRuntimeRegistry,
        GenerativeUiRuntimeRegistry? generativeUiRuntimeRegistry,
        IContextPageManager? contextPageManager,
        IThreadAgentRefreshService? threadAgentRefreshService,
        ILogger logger)
    {
        connection.CancelAllSubscriptions();
        wireAcpProxy?.UnbindTransport(transport);
        if (visualizationRuntimeRegistry != null)
        {
            foreach (var threadId in visualizationRuntimeRegistry.UnbindTransport(transport))
            {
                contextPageManager?.ReleaseStablePage(threadId, ContextPageKeys.Visualization());
                if (threadAgentRefreshService != null)
                    await RefreshThreadAgentAfterCapabilityCleanupAsync(threadAgentRefreshService, threadId, logger);
            }
        }
        if (generativeUiRuntimeRegistry != null)
        {
            foreach (var threadId in generativeUiRuntimeRegistry.UnbindConnection(connection))
            {
                contextPageManager?.ReleaseStablePage(threadId, ContextPageKeys.GenerativeUi());
                if (threadAgentRefreshService != null)
                    await RefreshThreadAgentAfterCapabilityCleanupAsync(threadAgentRefreshService, threadId, logger);
            }
        }
        if (wireRuntimeAdditionalContextProvider != null)
        {
            foreach (var threadId in wireRuntimeAdditionalContextProvider.UnbindTransport(transport))
                contextPageManager?.ReleaseStablePage(threadId, ContextPageKeys.RuntimeAdditionalContext());
        }
    }

    internal static async Task RefreshThreadAgentAfterCapabilityCleanupAsync(
        IThreadAgentRefreshService refreshService,
        string threadId,
        ILogger logger)
    {
        try
        {
            await refreshService.RefreshThreadAgentAsync(threadId, CancellationToken.None);
        }
        catch (KeyNotFoundException ex) when (
            ex.Message.Contains($"Thread '{threadId}' not found", StringComparison.Ordinal))
        {
            logger.LogDebug(ex, "Skipped capability cleanup refresh for deleted thread {ThreadId}.", threadId);
        }
        catch (InvalidOperationException ex) when (
            ex.Message.Contains("permanently deleted", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogDebug(ex, "Skipped capability cleanup refresh while thread {ThreadId} is being deleted.", threadId);
        }
    }
}
