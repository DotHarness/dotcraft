using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using DotCraft.RemoteTools;
using DotCraft.Tools;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class RemoteToolHostPairingTests
{
    [Fact]
    public void Runtime_ParseInvite_WritesNothing()
    {
        using var home = new TemporaryDirectory();
        using var scope = new HubEnvironmentScope(null, null);
        var runtime = RemoteToolHostRuntime.Create(new RemoteToolHostRuntimeOptions { CraftHome = home.Path });

        var direct = RemoteToolHostRuntime.ParseInvite("http://192.168.1.5:47600/i/inv_abcdefgh");
        var deepLink = RemoteToolHostRuntime.ParseInvite(
            "dotcraft://satellite/join?invite="
            + Uri.EscapeDataString("http://192.168.1.5:47600/i/inv_abcdefgh"));

        Assert.Equal("inv_abcdefgh", direct.InviteId);
        Assert.Equal("192.168.1.5", direct.InviterDisplayName);
        Assert.Equal(new Uri("http://192.168.1.5:47600"), direct.HubEndpoint);
        Assert.Equal(direct, deepLink);
        Assert.Empty(Directory.GetFileSystemEntries(home.Path));
        Assert.Equal(RemoteToolHostStatus.Offline, runtime.Status);
        Assert.Empty(runtime.Peers);

        Assert.Throws<FormatException>(() => RemoteToolHostRuntime.ParseInvite("http://host:47600/join/abc"));
        Assert.Throws<FormatException>(() =>
            RemoteToolHostRuntime.ParseInvite("dotcraft://workspace/open?path=C:%5Crepo"));
    }

    [Fact]
    public async Task Runtime_ResolveInvite_WritesNothing()
    {
        using var home = new TemporaryDirectory();
        using var hub = new HttpListener();
        var port = RemoteToolHostTestHost.GetAvailablePort();
        hub.Prefixes.Add($"http://127.0.0.1:{port}/");
        hub.Start();
        var served = Task.Run(async () =>
        {
            var context = await hub.GetContextAsync();
            var body = Encoding.UTF8.GetBytes(
                """
                {"inviteId":"inv_abcdefgh","inviterDisplayName":"Ann",
                "expiresAt":"2030-01-01T00:00:00+00:00","hubEndpoint":"http://127.0.0.1"}
                """);
            context.Response.ContentType = "application/json";
            await context.Response.OutputStream.WriteAsync(body);
            context.Response.Close();
        });

        var parsed = RemoteToolHostRuntime.ParseInvite($"http://127.0.0.1:{port}/i/inv_abcdefgh");
        var resolved = await RemoteToolHostRuntime.ResolveInviteAsync(parsed);
        await served;

        Assert.Equal("Ann", resolved.InviterDisplayName);
        Assert.Equal(new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero), resolved.ExpiresAt);
        Assert.Equal(parsed.InviteId, resolved.InviteId);
        Assert.Equal(parsed.HubEndpoint, resolved.HubEndpoint);
        Assert.Empty(Directory.GetFileSystemEntries(home.Path));
    }

    [Fact]
    public async Task Runtime_ResolveInvite_KeepsTheParsedInvite_WhenTheHubDoesNotAnswer()
    {
        var port = RemoteToolHostTestHost.GetAvailablePort();
        var parsed = RemoteToolHostRuntime.ParseInvite($"http://127.0.0.1:{port}/i/inv_abcdefgh");

        Assert.Equal(parsed, await RemoteToolHostRuntime.ResolveInviteAsync(parsed));
    }

    [Fact]
    public async Task Runtime_FailedPairing_WaitsForHubCloseAndPreservesSaveErrorOnDisconnect()
    {
        using var home = new TemporaryDirectory();
        var storage = new RemoteToolHostStorage(home.Path);
        Directory.CreateDirectory(storage.RootPath);
        await File.WriteAllTextAsync(storage.CredentialsPath, string.Empty);
        await using var runtime = new RemoteToolHostRuntime(storage, "host-machine");
        using var hub = new HttpListener();
        var address = $"http://127.0.0.1:{RemoteToolHostTestHost.GetAvailablePort()}";
        hub.Prefixes.Add(address + "/");
        hub.Start();

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        var invite = RemoteToolHostRuntime.ParseInvite($"{address}/i/inv_abcdefgh");
        var joining = runtime.AcceptInviteAsync(new(invite, home.Path), token);
        var context = await hub.GetContextAsync().WaitAsync(token);
        using var socket = (await context.AcceptWebSocketAsync(null)).WebSocket;
        Assert.Equal(SatelliteWire.Hello, (await SatelliteWire.ReceiveAsync(socket, token))?.Kind);
        await SatelliteWire.SendAsync(socket, new SatelliteFrame
        {
            Kind = SatelliteWire.Welcome,
            PeerId = "sat_1",
            Credential = "test-credential"
        }, token);

        Assert.Equal(SatelliteWire.Unpaired, (await SatelliteWire.ReceiveAsync(socket, token))?.Kind);
        Assert.Null(await SatelliteWire.ReceiveAsync(socket, token));
        Assert.False(joining.IsCompleted);
        socket.Abort();

        var error = await Assert.ThrowsAsync<RemoteToolHostException>(() => joining);
        Assert.Equal(RemoteToolErrorCodes.PairingNotSaved, error.Code);
        Assert.True(error.InnerException is IOException or UnauthorizedAccessException);
    }

    [Fact]
    public void Runtime_PeerConnections_FollowTheInvitationScheme()
    {
        var secure = RemoteToolHostRuntime.ParseInvite("https://hub.example.com:47600/i/inv_abcdefgh");
        var plain = RemoteToolHostRuntime.ParseInvite("http://192.168.1.5:47600/i/inv_abcdefgh");

        var securePeer = PairedWith(secure.HubEndpoint);
        Assert.Equal(
            new Uri("wss://hub.example.com:47600/satellite/control?peer=sat_1"),
            securePeer.ControlUri);
        Assert.Equal(
            new Uri("wss://hub.example.com:47600/satellite/data?peer=sat_1&session=s1"),
            securePeer.DataUri("s1"));

        var plainPeer = PairedWith(plain.HubEndpoint);
        Assert.Equal(new Uri("ws://192.168.1.5:47600/satellite/control?peer=sat_1"), plainPeer.ControlUri);
        Assert.Equal(
            new Uri("ws://192.168.1.5:47600/satellite/data?peer=sat_1&session=s1"),
            plainPeer.DataUri("s1"));
    }

    [Theory]
    [InlineData("hubScheme")]
    [InlineData("workspaceId")]
    [InlineData("authorizationMode")]
    public void Storage_PeerRequiresConnectionAndAuthorization(string field)
    {
        var peer = JsonSerializer.SerializeToNode(PairedWith(new Uri("https://hub.example.com")),
            RemoteToolHostProtocol.JsonOptions)!.AsObject();
        peer.Remove(field);

        Assert.Throws<JsonException>(() => peer.Deserialize<RemoteToolHubPeer>(RemoteToolHostProtocol.JsonOptions));
    }

    [Fact]
    public void Serve_WithoutPairing_FailsWithJoinHint()
    {
        using var home = new TemporaryDirectory();
        var storage = new RemoteToolHostStorage(home.Path);
        RemoteToolHostTestHost.Setup(storage, new Dictionary<string, string>(StringComparer.Ordinal));

        var error = Assert.Throws<RemoteToolHostException>(
            () => new RemoteToolHostOutboundHost(storage).Prepare());

        Assert.Contains("tool-host join", error.Message, StringComparison.Ordinal);
        Assert.False(File.Exists(storage.ServeLockPath));
    }

    [Fact]
    public void Client_MapsSatelliteOfflineCloseStatus_ToHostOffline()
    {
        var transport = new IOException("The remote party closed the WebSocket.");

        var offline = RemoteExecutionSession.MapConnectionError(transport, null, "satelliteOffline");
        var failed = RemoteExecutionSession.MapConnectionError(transport, null, "satelliteSessionFailed");
        var unknown = RemoteExecutionSession.MapConnectionError(transport, null, null);

        Assert.Equal(RemoteToolErrorCodes.HostOffline, offline.Code);
        Assert.Equal(RemoteToolErrorCodes.SatelliteSessionFailed, failed.Code);
        Assert.Equal(RemoteToolErrorCodes.HostOffline, unknown.Code);
    }

    [Fact]
    public async Task Client_ReportsHubUnavailable_WhenNoHubLock()
    {
        using var home = new TemporaryDirectory();
        using var scope = new HubEnvironmentScope(null, null);
        using var directory = new HubRemoteToolHostDirectory(new HubEndpointProvider(home.Path));
        await using var client = new RemoteToolHostClient(directory);

        var error = await Assert.ThrowsAsync<RemoteToolHostException>(async () =>
            await client.ListAsync("thread"));

        Assert.Equal(RemoteToolErrorCodes.HubUnavailable, error.Code);
    }

    [Fact]
    public async Task Client_ForgetThread_ReleasesTheSnapshotOfAnUnroutedThread()
    {
        using var home = new TemporaryDirectory();
        using var scope = new HubEnvironmentScope(null, null);
        using var directory = new HubRemoteToolHostDirectory(new HubEndpointProvider(home.Path));
        await using var client = new RemoteToolHostClient(directory);
        var snapshot = PublishSnapshot(client, "thread");

        client.ForgetThread("thread");
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();

        Assert.False(snapshot.IsAlive);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference PublishSnapshot(RemoteToolHostClient client, string threadId)
    {
        var snapshot = new EffectiveToolSnapshotBuilder().Build([], 1);
        client.UpdateRemoteToolSnapshot(threadId, snapshot);
        return new WeakReference(snapshot);
    }

    [Fact]
    public async Task Client_ListsPeersFromHub_WithoutOpeningDataConnection()
    {
        const string body = """
        [
          {
            "peerId": "sat_remote",
            "displayName": "Ann",
            "online": true,
            "workspaces": [
              { "workspaceId": "repo", "path": "C:\\repo", "busy": true, "busyOwner": "other" }
            ]
          }
        ]
        """;
        var requests = new ConcurrentQueue<string>();
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        await using var hub = builder.Build();
        hub.Run(context =>
        {
            requests.Enqueue($"{context.Request.Method} {context.Request.Path}");
            context.Response.ContentType = "application/json";
            return context.Response.WriteAsync(body, context.RequestAborted);
        });
        await hub.StartAsync();

        var endpoint = new HubEndpoint(new Uri(hub.Urls.Single()), "hub-token");
        using var directory = new HubRemoteToolHostDirectory(new FixedHubEndpointProvider(endpoint));
        await using var client = new RemoteToolHostClient(directory);

        var catalog = await client.ListAsync("thread");

        var host = Assert.Single(catalog.Hosts);
        Assert.Equal("sat_remote", host.HostId);
        Assert.True(host.Online);
        var workspace = Assert.Single(host.Workspaces);
        Assert.Equal("repo", workspace.WorkspaceId);
        Assert.False(workspace.Available);
        Assert.Equal("other", workspace.BusyOwner);
        Assert.Equal("GET /v1/satellites", Assert.Single(requests));
    }

    private static RemoteToolHubPeer PairedWith(Uri hub) => new()
    {
        PeerId = "sat_1",
        HubHost = hub.Host,
        HubPort = hub.Port,
        HubScheme = hub.Scheme,
        WorkspaceId = "repo",
        AuthorizationMode = RemoteToolAuthorization.FullAccess,
        PairedAt = DateTimeOffset.UtcNow
    };

    private sealed class FixedHubEndpointProvider(HubEndpoint endpoint) : IHubEndpointProvider
    {
        public HubEndpoint TryResolve() => endpoint;
    }

    private sealed class HubEnvironmentScope : IDisposable
    {
        private const string BaseUrlVariable = "DOTCRAFT_HUB_API_BASE_URL";
        private const string TokenVariable = "DOTCRAFT_HUB_TOKEN";
        private readonly string? _baseUrl = Environment.GetEnvironmentVariable(BaseUrlVariable);
        private readonly string? _token = Environment.GetEnvironmentVariable(TokenVariable);

        public HubEnvironmentScope(string? baseUrl, string? token)
        {
            Environment.SetEnvironmentVariable(BaseUrlVariable, baseUrl);
            Environment.SetEnvironmentVariable(TokenVariable, token);
        }

        public void Dispose()
        {
            Environment.SetEnvironmentVariable(BaseUrlVariable, _baseUrl);
            Environment.SetEnvironmentVariable(TokenVariable, _token);
        }
    }
    [Fact]
    public async Task Join_WithoutWorkspace_AndNoTrayClient_AsksForWorkspace()
    {
        var error = await Assert.ThrowsAsync<ArgumentException>(() => RemoteToolHostCliRunner.JoinAsync(
            "http://ann-pc:47600/i/inv_abcdefgh",
            workspacePath: null,
            TextWriter.Null,
            CancellationToken.None));

        Assert.Contains("--workspace", error.Message, StringComparison.Ordinal);
    }

}
