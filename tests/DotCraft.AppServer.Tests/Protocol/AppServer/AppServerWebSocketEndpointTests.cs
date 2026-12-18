using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Sessions;
using DotCraft.GenerativeUi;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class AppServerWebSocketEndpointTests : IAsyncDisposable
{
    private readonly string _tempDir;
    private readonly TestableSessionService _sessionService;

    public AppServerWebSocketEndpointTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "AppServerWsEndpoint_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);
        _sessionService = new TestableSessionService(new ThreadStore(_tempDir));
    }

    public ValueTask DisposeAsync()
    {
        try { Directory.Delete(_tempDir, recursive: true); } catch { }
        return ValueTask.CompletedTask;
    }

    [Fact]
    public async Task HandleAsync_RejectsUnauthenticatedAndNonWebSocketRequests()
    {
        var authenticator = new BearerTokenAppServerConnectionAuthenticator("secret-token");
        await using var host = await StartTestServerAsync(
            authenticator,
            (_, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(
                new AppServerWebSocketSessionContext { SessionService = _sessionService }));

        using var http = new HttpClient { BaseAddress = host.HttpBaseUri };

        using var missingToken = await http.GetAsync("/ws");
        Assert.Equal(HttpStatusCode.Unauthorized, missingToken.StatusCode);

        using var wrongToken = await http.GetAsync("/ws?token=wrong");
        Assert.Equal(HttpStatusCode.Unauthorized, wrongToken.StatusCode);

        using var validTokenHttp = await http.GetAsync("/ws?token=secret-token");
        Assert.Equal(HttpStatusCode.BadRequest, validTokenHttp.StatusCode);

        using var bearerReq = new HttpRequestMessage(HttpMethod.Get, "/ws");
        bearerReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "secret-token");
        using var bearerResp = await http.SendAsync(bearerReq);
        Assert.Equal(HttpStatusCode.BadRequest, bearerResp.StatusCode);
    }

    [Fact]
    public async Task HandleAsync_ReturnsNotFoundWhenSessionFactoryReturnsNull()
    {
        await using var host = await StartTestServerAsync(
            AnonymousAppServerConnectionAuthenticator.Instance,
            (_, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(null));

        using var ws = new ClientWebSocket();
        var ex = await Assert.ThrowsAsync<WebSocketException>(() =>
            ws.ConnectAsync(host.WsUri, CancellationToken.None));
        Assert.Contains("404", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task HandleAsync_PropagatesPrincipalToConnectionAndProtocolExtension()
    {
        var extension = new PrincipalEchoExtension();
        var disconnected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        AppServerConnectionPrincipal? connectedPrincipal = null;

        var authenticator = new DelegateAuthenticator(ctx =>
        {
            var token = ctx.Request.Query["token"].FirstOrDefault();
            if (token != "member-token")
                return AppServerAuthenticationResult.Fail(StatusCodes.Status401Unauthorized, "Invalid member token");

            return AppServerAuthenticationResult.Success(
                AppServerConnectionPrincipal.Authenticated(
                    subjectId: "member_42",
                    displayName: "Alex Chen",
                    properties: new Dictionary<string, string> { ["space"] = "pay-core" }));
        });

        await using var host = await StartTestServerAsync(
            authenticator,
            (principal, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(
                new AppServerWebSocketSessionContext
                {
                    SessionService = _sessionService,
                    Services = new AppServerConnectionServices
                    {
                        ProtocolExtensions = [extension]
                    },
                    OnConnected = (_, conn) => connectedPrincipal = conn.Principal,
                    OnDisconnected = (_, _) => disconnected.TrySetResult()
                }));

        await using (var client = await WebSocketClientConnection.ConnectAsync(host.WsUri, "member-token", CancellationToken.None))
        {
            await client.Wire.InitializeAsync("external-test", "0.1.0");
            using var echo = await client.Wire.SendRequestAsync("ext/test/whoami", new { });
            var result = echo.RootElement.GetProperty("result");

            Assert.Equal("member_42", result.GetProperty("subjectId").GetString());
            Assert.Equal("Alex Chen", result.GetProperty("displayName").GetString());
            Assert.Equal("pay-core", result.GetProperty("space").GetString());
        }

        Assert.NotNull(connectedPrincipal);
        Assert.True(connectedPrincipal!.IsAuthenticated);
        Assert.Equal("member_42", connectedPrincipal.SubjectId);
        await disconnected.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task HandleAsync_RegistersThreadSubscribersAndUnbindsCapabilitiesOnDisconnect()
    {
        var subscribers = new AppServerThreadSubscribers();
        var acpProxy = new WireAcpExtensionProxy();
        var disconnectedCount = 0;
        var allDisconnected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        await using var host = await StartTestServerAsync(
            AnonymousAppServerConnectionAuthenticator.Instance,
            (_, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(
                new AppServerWebSocketSessionContext
                {
                    SessionService = _sessionService,
                    Services = new AppServerConnectionServices
                    {
                        ThreadSubscribers = subscribers,
                        WireAcpExtensionProxy = acpProxy
                    },
                    OnDisconnected = (_, _) =>
                    {
                        if (Interlocked.Increment(ref disconnectedCount) == 2)
                            allDisconnected.TrySetResult();
                    }
                }));

        string threadId;
        await using (var clientA = await WebSocketClientConnection.ConnectAsync(host.WsUri, token: null, CancellationToken.None))
        await using (var clientB = await WebSocketClientConnection.ConnectAsync(host.WsUri, token: null, CancellationToken.None))
        {
            await clientA.Wire.InitializeAsync(
                "client-a",
                "0.1.0",
                acpExtensions: new DotCraft.Protocol.AppServer.AcpExtensionCapability { FsReadTextFile = true });
            await clientB.Wire.InitializeAsync("client-b", "0.1.0");

            using var startResp = await clientA.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "appserver", userId = "test", workspacePath = _tempDir }
            });
            threadId = startResp.RootElement.GetProperty("result").GetProperty("thread").GetProperty("id").GetString()!;
            await clientB.Wire.SendRequestAsync("thread/resume", new { threadId });

            var prevBefore = DotCraft.Tracing.TracingChatClient.CurrentSessionKey;
            try
            {
                DotCraft.Tracing.TracingChatClient.CurrentSessionKey = threadId;
                Assert.True(acpProxy.SupportsFileRead);
            }
            finally
            {
                DotCraft.Tracing.TracingChatClient.CurrentSessionKey = prevBefore;
            }

            var thread = await _sessionService.GetThreadAsync(threadId);
            Assert.NotNull(thread);
            thread!.Turns.Add(new SessionTurn { Id = "turn_1", Status = TurnStatus.Completed });

            using var rollbackResp = await clientA.Wire.SendRequestAsync("thread/rollback", new { threadId, numTurns = 1 });
            Assert.False(rollbackResp.RootElement.TryGetProperty("error", out _));
            using var rolledBack = await clientB.Wire.WaitForNotificationAsync("thread/rolledBack", TimeSpan.FromSeconds(5));
            Assert.NotNull(rolledBack);
            Assert.Equal(threadId, rolledBack!.RootElement.GetProperty("params").GetProperty("threadId").GetString());
        }

        await allDisconnected.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var prevAfter = DotCraft.Tracing.TracingChatClient.CurrentSessionKey;
        try
        {
            DotCraft.Tracing.TracingChatClient.CurrentSessionKey = threadId;
            Assert.False(acpProxy.SupportsFileRead);
        }
        finally
        {
            DotCraft.Tracing.TracingChatClient.CurrentSessionKey = prevAfter;
        }
    }

    [Fact]
    public async Task HandleAsync_DoesNotPublishConnectionWhenHandlerConstructionFails()
    {
        var subscribers = new AppServerThreadSubscribers();
        var connectedCount = 0;
        var disconnectedCount = 0;

        await using var host = await StartTestServerAsync(
            AnonymousAppServerConnectionAuthenticator.Instance,
            (_, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(
                new AppServerWebSocketSessionContext
                {
                    SessionService = _sessionService,
                    Services = new AppServerConnectionServices
                    {
                        ThreadSubscribers = subscribers,
                        ProtocolExtensions = [new PrincipalEchoExtension(), new PrincipalEchoExtension()]
                    },
                    OnConnected = (_, _) => Interlocked.Increment(ref connectedCount),
                    OnDisconnected = (_, _) => Interlocked.Increment(ref disconnectedCount)
                }));

        using var ws = new ClientWebSocket();
        await ws.ConnectAsync(host.WsUri, CancellationToken.None);
        var buf = new byte[64];
        try
        {
            await ws.ReceiveAsync(buf, CancellationToken.None);
        }
        catch (WebSocketException)
        {
        }

        Assert.Equal(0, connectedCount);
        Assert.Equal(0, disconnectedCount);
    }

    [Fact]
    public async Task HandleAsync_InvokesOnDisconnectedWhenCapabilityRefreshThrows()
    {
        var failingSessions = new FailingRefreshSessionService(new ThreadStore(_tempDir));
        var generativeUi = new GenerativeUiRuntimeRegistry();
        var disconnected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        await using var host = await StartTestServerAsync(
            AnonymousAppServerConnectionAuthenticator.Instance,
            (_, _, _) => ValueTask.FromResult<AppServerWebSocketSessionContext?>(
                new AppServerWebSocketSessionContext
                {
                    SessionService = failingSessions,
                    Services = new AppServerConnectionServices
                    {
                        GenerativeUiRuntimeRegistry = generativeUi
                    },
                    OnDisconnected = (_, _) => disconnected.TrySetResult()
                }));

        await using (var client = await WebSocketClientConnection.ConnectAsync(host.WsUri, token: null, CancellationToken.None))
        {
            await client.Wire.SendRequestAsync("initialize", new
            {
                clientInfo = new { name = "client-fail", version = "0.1.0" },
                capabilities = new { generativeUi = true }
            });
            await client.Wire.SendNotificationAsync("initialized");
            using var started = await client.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "appserver", userId = "test", workspacePath = _tempDir }
            });
            Assert.False(started.RootElement.TryGetProperty("error", out _));
        }

        await disconnected.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }

    private sealed class FailingRefreshSessionService(ThreadStore store) : TestableSessionService(store), IThreadAgentRefreshService
    {
        Task IThreadAgentRefreshService.RefreshThreadAgentAsync(string threadId, CancellationToken ct) =>
            throw new InvalidOperationException("Simulated provider failure");
    }

    private static async Task<RunningWsHost> StartTestServerAsync(
        IAppServerConnectionAuthenticator authenticator,
        Func<AppServerConnectionPrincipal, HttpContext, CancellationToken, ValueTask<AppServerWebSocketSessionContext?>> sessionFactory)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var app = builder.Build();
        app.UseWebSockets();
        app.Map("/ws", ctx => AppServerWebSocketEndpoint.HandleAsync(
            ctx,
            authenticator,
            sessionFactory,
            NullLogger.Instance,
            app.Lifetime.ApplicationStopping));

        await app.StartAsync();
        var address = app.Urls.Single();
        return new RunningWsHost(app, new Uri(address));
    }

    private sealed class RunningWsHost(WebApplication app, Uri httpBaseUri) : IAsyncDisposable
    {
        public Uri HttpBaseUri { get; } = httpBaseUri;
        public Uri WsUri { get; } = new($"ws://{httpBaseUri.Host}:{httpBaseUri.Port}/ws");

        public async ValueTask DisposeAsync()
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    private sealed class DelegateAuthenticator(Func<HttpContext, AppServerAuthenticationResult> authenticate)
        : IAppServerConnectionAuthenticator
    {
        public ValueTask<AppServerAuthenticationResult> AuthenticateAsync(HttpContext httpContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(authenticate(httpContext));
    }

    private sealed class PrincipalEchoExtension : IAppServerProtocolExtension
    {
        public IReadOnlyCollection<string> Methods { get; } = ["ext/test/whoami"];

        public void ContributeCapabilities(AppServerCapabilityBuilder builder) =>
            builder.SetExtension("principalEcho", true);

        public Task<object?> HandleAsync(AppServerIncomingMessage msg, AppServerExtensionContext context) =>
            Task.FromResult<object?>(new
            {
                subjectId = context.Principal.SubjectId,
                displayName = context.Principal.DisplayName,
                space = context.Principal.Properties.TryGetValue("space", out var space) ? space : null
            });
    }
}
