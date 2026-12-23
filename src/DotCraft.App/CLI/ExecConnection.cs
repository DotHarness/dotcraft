using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Common;
using DotCraft.Hub;

namespace DotCraft.CLI;

internal static class ExecConnection
{
    public static async Task<WebSocketClientConnection> ConnectAsync(
        CliConfig cliConfig,
        string workspacePath,
        CancellationToken ct,
        bool requireThreadComposition = false)
    {
        WebSocketClientConnection connection;
        if (!string.IsNullOrWhiteSpace(cliConfig.AppServerUrl))
        {
            var wsUri = new Uri(cliConfig.AppServerUrl);
            await Console.Error.WriteLineAsync($"[CLI] Connecting to AppServer at {wsUri}...").ConfigureAwait(false);
            connection = await WebSocketClientConnection.ConnectAsync(wsUri, cliConfig.AppServerToken, ct).ConfigureAwait(false);
        }
        else
        {
            await Console.Error.WriteLineAsync("[CLI] Ensuring local AppServer through Hub...").ConfigureAwait(false);
            var ensured = await new HubClient(cliConfig.AppServerBin)
                .EnsureAppServerAsync(workspacePath, "dotcraft-cli", ct)
                .ConfigureAwait(false);
            if (!ensured.Endpoints.TryGetValue("appServerWebSocket", out var wsUrl)
                || string.IsNullOrWhiteSpace(wsUrl))
            {
                throw new HubClientException(
                    "endpointUnavailable",
                    "Hub did not return an AppServer WebSocket endpoint.");
            }

            var endpoint = new Uri(wsUrl);
            if (requireThreadComposition)
            {
                endpoint = new UriBuilder(endpoint)
                {
                    Path = endpoint.AbsolutePath.TrimEnd('/') + "/thread-composition"
                }.Uri;
            }
            connection = await WebSocketClientConnection.ConnectAsync(endpoint, token: null, ct).ConfigureAwait(false);
        }

        try
        {
            connection.Wire.ServerRequestHandler = static request =>
            {
                using (request)
                {
                    var method = request.RootElement.TryGetProperty("method", out var m)
                        && m.ValueKind == JsonValueKind.String
                        ? m.GetString()
                        : "unknown";
                    throw new AppServerException(
                        AppServerErrors.MethodNotFoundCode,
                        $"CLI does not handle server request '{method}'.");
                }
            };
            using var initialization = await connection.Wire.InitializeAsync(
                clientName: "dotcraft-cli",
                clientVersion: AppVersion.Informational,
                approvalSupport: false,
                requestUserInputSupport: false,
                streamingSupport: true,
                commandExecutionStreaming: true,
                toolExecutionLifecycle: true,
                ct: ct).ConfigureAwait(false);
            if (requireThreadComposition && !SupportsThreadComposition(initialization.RootElement))
                throw new InvalidOperationException("The AppServer connection does not support custom system prompts or tool selection.");

            return connection;
        }
        catch
        {
            await connection.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    private static bool SupportsThreadComposition(JsonElement response) =>
        response.TryGetProperty("result", out var result)
        && result.ValueKind == JsonValueKind.Object
        && result.TryGetProperty("capabilities", out var capabilities)
        && capabilities.ValueKind == JsonValueKind.Object
        && capabilities.TryGetProperty("threadComposition", out var supported)
        && supported.ValueKind == JsonValueKind.True;
}
