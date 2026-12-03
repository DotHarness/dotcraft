using System.Diagnostics;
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
            await ConfigureWorkspaceAsync(workspace, profile, deadline.Token);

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

    [Fact]
    public async Task SelfHostedListenerHonorsWorkspaceCompositionOptInWithCliToken()
    {
        var root = Directory.CreateTempSubdirectory("dotcraft-composition-endpoint-").FullName;
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        try
        {
            var workspace = Path.Combine(root, "workspace");
            var profile = Path.Combine(root, "profile");
            await ConfigureWorkspaceAsync(workspace, profile, deadline.Token);

            var token = Guid.NewGuid().ToString("N");
            var startInfo = new ProcessStartInfo("dotnet")
            {
                WorkingDirectory = workspace,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            foreach (var arg in new[] { typeof(AppServerHost).Assembly.Location, "app-server", "--listen", "ws+stdio://127.0.0.1:0", "--token", token })
                startInfo.ArgumentList.Add(arg);
            startInfo.Environment["HOME"] = profile;
            startInfo.Environment["USERPROFILE"] = profile;
            startInfo.Environment[ManagedAppServerEnvironment.ManagedFlag] = "0";

            using var process = Process.Start(startInfo)
                ?? throw new InvalidOperationException("Failed to start DotCraft AppServer.");
            var drain = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
            try
            {
                await using var wire = new AppServerWireClient(
                    process.StandardOutput.BaseStream, process.StandardInput.BaseStream);
                wire.Start();
                using var ready = await wire.InitializeAsync(ct: deadline.Token);

                var info = AppServerWorkspaceLock.TryRead(AppServerWorkspaceLock.GetLockFilePath(Path.Combine(workspace, ".craft")));
                Assert.NotNull(info);
                var endpoint = new UriBuilder(info.Endpoints["appServerWebSocket"]) { Query = $"token={token}" }.Uri;
                await using var connection = await WebSocketClientConnection.ConnectAsync(endpoint, ct: deadline.Token);
                using var init = await connection.Wire.InitializeAsync(ct: deadline.Token);
                Assert.True(init.RootElement.GetProperty("result").GetProperty("capabilities")
                    .GetProperty("threadComposition").GetBoolean());
                using var started = await connection.Wire.SendRequestAsync("thread/start", new
                {
                    identity = new { channelName = "cli", userId = "local", workspacePath = workspace },
                    composition = new { systemPrompt = "", tools = Array.Empty<string>() },
                    ephemeral = true,
                }, ct: deadline.Token);
                Assert.False(started.RootElement.TryGetProperty("error", out _), started.RootElement.GetRawText());
                Assert.True(started.RootElement.GetProperty("result").GetProperty("compositionApplied").GetBoolean());
            }
            finally
            {
                if (!process.HasExited)
                    process.Kill(entireProcessTree: true);
                await process.WaitForExitAsync();
                await drain;
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static async Task ConfigureWorkspaceAsync(string workspace, string profile, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.Combine(workspace, ".craft"));
        Directory.CreateDirectory(Path.Combine(profile, ".craft"));
        await File.WriteAllTextAsync(Path.Combine(profile, ".craft", "config.json"), "{}", ct);
        await File.WriteAllTextAsync(Path.Combine(workspace, ".craft", "config.json"), """
            {
              "ProviderId": "test",
              "ProviderPreferences": { "test": { "Model": "test-model" } },
              "Providers": {
                "test": { "Protocol": "openai-chat-completions", "ApiKey": "test-key", "EndPoint": "http://127.0.0.1:9/v1", "StreamMaxRetries": 0 }
              },
              "AppServer": { "WebSocket": { "AllowThreadComposition": true } },
              "DashBoard": { "Enabled": false },
              "Automations": { "Enabled": false },
              "Dreams": { "Enabled": false }
            }
            """, ct);
    }
}
