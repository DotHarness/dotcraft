using System.Globalization;
using System.Net;
using System.Net.WebSockets;
using DotCraft.AppServer;
using DotCraft.CLI;
using DotCraft.Hub;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class ThreadCompositionEndpointTests
{
    [Fact]
    public async Task ManagedCompositionRequiresTheAuthenticatedDirectEndpoint()
    {
        var root = Directory.CreateTempSubdirectory("dotcraft-composition-endpoint-").FullName;
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        try
        {
            var workspace = Path.Combine(root, "workspace");
            var profile = Path.Combine(root, "profile");
            Directory.CreateDirectory(Path.Combine(workspace, ".craft"));
            Directory.CreateDirectory(Path.Combine(profile, ".craft"));
            await File.WriteAllTextAsync(Path.Combine(profile, ".craft", "config.json"), "{}", deadline.Token);
            await File.WriteAllTextAsync(Path.Combine(workspace, ".craft", "config.json"), """
                {
                  "ProviderId": "test",
                  "ProviderPreferences": { "test": { "Model": "test-model" } },
                  "Providers": {
                    "test": { "Protocol": "openai-chat-completions", "ApiKey": "test-key", "EndPoint": "http://127.0.0.1:9/v1", "StreamMaxRetries": 0 }
                  },
                  "DashBoard": { "Enabled": false },
                  "Automations": { "Enabled": false },
                  "Dreams": { "Enabled": false }
                }
                """, deadline.Token);

            var token = Guid.NewGuid().ToString("N");
            await using var server = await AppServerProcess.StartAsync(
                dotcraftBin: typeof(AppServerHost).Assembly.Location,
                workspacePath: workspace,
                environmentVariables: new Dictionary<string, string?>
                {
                    ["HOME"] = profile,
                    ["USERPROFILE"] = profile,
                    [ManagedAppServerEnvironment.ManagedFlag] = "1",
                    [ManagedAppServerEnvironment.WebSocketHost] = "127.0.0.1",
                    [ManagedAppServerEnvironment.WebSocketPort] = HubPortAllocator.AllocateLoopbackPort().ToString(CultureInfo.InvariantCulture),
                    [ManagedAppServerEnvironment.WebSocketToken] = token,
                    [ManagedAppServerEnvironment.HubApiBaseUrl] = null,
                    [ManagedAppServerEnvironment.HubToken] = null,
                },
                createNoWindow: true,
                ct: deadline.Token);

            var ordinaryEndpoint = WebSocketAppServerTestHost.ReadEndpoint(workspace, server);
            Assert.Equal("/ws", ordinaryEndpoint.AbsolutePath);
            var compositionEndpoint = new UriBuilder(ordinaryEndpoint) { Path = "/ws/thread-composition" }.Uri;
            var threadStart = new
            {
                identity = new { channelName = "cli", userId = "local", workspacePath = workspace },
                composition = new { systemPrompt = "", tools = Array.Empty<string>() },
                ephemeral = true,
            };

            await using var ordinary = await WebSocketClientConnection.ConnectAsync(ordinaryEndpoint, ct: deadline.Token);
            using var ordinaryInit = await ordinary.Wire.InitializeAsync(clientName: "dotcraft-cli", ct: deadline.Token);
            Assert.False(ordinaryInit.RootElement.GetProperty("result").GetProperty("capabilities")
                .TryGetProperty("threadComposition", out _));
            using var denied = await ordinary.Wire.SendRequestAsync("thread/start", threadStart, ct: deadline.Token);
            Assert.Equal(AppServerErrors.UnsupportedCode, denied.RootElement.GetProperty("error").GetProperty("code").GetInt32());

            await using var authorized = await WebSocketClientConnection.ConnectAsync(compositionEndpoint, ct: deadline.Token);
            using var authorizedInit = await authorized.Wire.InitializeAsync(clientName: "dotcraft-cli", ct: deadline.Token);
            Assert.True(authorizedInit.RootElement.GetProperty("result").GetProperty("capabilities")
                .GetProperty("threadComposition").GetBoolean());
            using var started = await authorized.Wire.SendRequestAsync("thread/start", threadStart, ct: deadline.Token);
            Assert.False(started.RootElement.TryGetProperty("error", out _), started.RootElement.GetRawText());
            Assert.True(started.RootElement.GetProperty("result").GetProperty("compositionApplied").GetBoolean());

            using var invalidToken = new ClientWebSocket();
            invalidToken.Options.CollectHttpResponseDetails = true;
            var unauthenticated = new UriBuilder(compositionEndpoint) { Query = "token=invalid" }.Uri;
            await Assert.ThrowsAsync<WebSocketException>(() => invalidToken.ConnectAsync(unauthenticated, deadline.Token));
            Assert.Equal(HttpStatusCode.Unauthorized, invalidToken.HttpStatusCode);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}
