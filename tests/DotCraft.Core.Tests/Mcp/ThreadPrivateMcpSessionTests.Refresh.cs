using System.Diagnostics;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed partial class ThreadPrivateMcpSessionTests
{
    [Fact]
    public async Task BlockedDiscovery_AllowsCreationAndPublishesLateToolsOnlyOnTheNextTurn()
    {
        await using var server = await GatedMcpServer.StartAsync();
        var client = new BlockingReplyClient();
        await using var harness = await Harness.CreateAsync(chatClient: client);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        var slow = Enumerable.Range(1, 4).Select(i => server.Config($"slow{i}")).ToArray();
        var thread = await harness.StartAsync(servers: slow).WaitAsync(ct);
        await server.ClientStarted.Task.WaitAsync(ct);
        var manager = (await harness.Sessions.GetEffectiveMcpRuntimeAsync(thread.Id, ct))!;

        var elapsed = Stopwatch.StartNew();
        var first = DrainTurnAsync(harness, thread.Id, ct);
        var reply = await client.Requests.Reader.ReadAsync(ct);
        elapsed.Stop();
        var before = await harness.Sessions.GetEffectiveToolSnapshotAsync(thread.Id, ct);
        server.Release();
        await manager.WaitForStartupCompletionAsync(ct);
        var after = await harness.Sessions.GetEffectiveToolSnapshotAsync(thread.Id, ct);
        reply.SetResult();
        await first.WaitAsync(ct);

        Assert.InRange(elapsed.Elapsed, TimeSpan.FromMilliseconds(750), TimeSpan.FromSeconds(3));
        Assert.DoesNotContain(before.Registrations.Values, item => item.Definition.Id.Kind == ToolSourceKind.Mcp);
        Assert.All(await manager.ListStatusesAsync(ct), status => Assert.Equal("ready", status.StartupState));
        Assert.DoesNotContain(after.Registrations.Values, item => item.Definition.Id.Kind == ToolSourceKind.Mcp);

        var next = DrainTurnAsync(harness, thread.Id, ct);
        reply = await client.Requests.Reader.ReadAsync(ct);
        var snapshot = await harness.Sessions.GetEffectiveToolSnapshotAsync(thread.Id, ct);
        reply.SetResult();
        await next.WaitAsync(ct);
        foreach (var config in slow)
            Assert.Contains(snapshot.ModelVisibleDefinitions, tool => tool.Name == McpToolNaming.CanonicalToolName(config.Name, "choose"));
    }

    [Fact]
    public async Task RunningTurn_KeepsItsBindingWhenAnotherThreadRepublishesTheCatalog()
    {
        var client = new BlockingReplyClient();
        await using var harness = await Harness.CreateAsync(chatClient: client);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await harness.CallAsync((await harness.StartAsync()).Id);
        var thread = await harness.StartAsync();
        var turn = DrainTurnAsync(harness, thread.Id, timeout.Token);
        var reply = await client.Requests.Reader.ReadAsync(timeout.Token);
        try
        {
            await harness.CallAsync((await harness.StartAsync()).Id);
            var result = await harness.CallAsync(thread.Id, 42);
            Assert.Equal(42, result.GetProperty("value").GetInt32());
        }
        finally
        {
            reply.SetResult();
            await turn.WaitAsync(timeout.Token);
        }
    }

    [Fact]
    public async Task Refresh_BlockedStartupDoesNotBlockTurnCancellationOrArchive()
    {
        await using var server = await GatedMcpServer.StartAsync();
        var client = new BlockingReplyClient();
        await using var harness = await Harness.CreateAsync(chatClient: client);
        var thread = await harness.StartAsync();
        var turn = DrainTurnAsync(harness, thread.Id);
        await client.Requests.Reader.ReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(15));
        var turnId = Assert.Single(thread.Turns).Id;
        var existing = await harness.Workspace.ListConfigsAsync();
        var slow = server.Config("slow");
        try
        {
            await harness.Workspace.ConfigureWorkspaceAsync([.. existing, slow]);
            var refresh = harness.Sessions.RefreshMcpRuntimesAsync();
            await server.ClientStarted.Task.WaitAsync(TimeSpan.FromSeconds(15));

            await harness.Sessions.CancelTurnAsync(thread.Id, turnId).WaitAsync(TimeSpan.FromSeconds(15));
            await turn.WaitAsync(TimeSpan.FromSeconds(15));
            Assert.Equal(TurnStatus.Cancelled, Assert.Single(thread.Turns).Status);
            await refresh.WaitAsync(TimeSpan.FromSeconds(15));

            await harness.Sessions.ArchiveThreadAsync(thread.Id).WaitAsync(TimeSpan.FromSeconds(15));
            await server.RequestCancelled.Task.WaitAsync(TimeSpan.FromSeconds(15));
            Assert.Equal(ThreadStatus.Archived, thread.Status);
            Assert.Null(await harness.Sessions.GetEffectiveMcpRuntimeAsync(thread.Id));
        }
        finally
        {
            server.Release();
        }

        await harness.Sessions.UnarchiveThreadAsync(thread.Id);
        await harness.Sessions.RefreshMcpRuntimesAsync();
        var restored = (await harness.Sessions.GetEffectiveMcpRuntimeAsync(thread.Id))!;
        await restored.EnsureServerReadyAsync(slow.Name);
        Assert.Equal("ready", Assert.Single(await restored.ListStatusesAsync(), status => status.Name == slow.Name).StartupState);
    }

    private static async Task DrainTurnAsync(Harness harness, string threadId, CancellationToken ct = default)
    {
        await foreach (var _ in harness.Sessions.SubmitInputAsync(threadId, "wait", ct: ct)) { }
    }

    private sealed class BlockingReplyClient : IChatClient
    {
        public Channel<TaskCompletionSource> Requests { get; } = Channel.CreateUnbounded<TaskCompletionSource>();

        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var reply = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            await Requests.Writer.WriteAsync(reply, cancellationToken);
            await reply.Task.WaitAsync(cancellationToken);
            yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }

    [Theory]
    [InlineData(0, "one", "one", "ready")]
    [InlineData(60000, "one", "one", "idle")]
    [InlineData(60000, "one", "two", "ready")]
    [InlineData(60000, null, null, "ready")]
    public async Task PrivateDiscovery_RequiresEveryPageFreshAndTheSameUser(
        int secondPageTtl, string? firstUser, string? nextUser, string expectedState)
    {
        await using var server = await GatedMcpServer.StartAsync();
        server.SecondPageTtl = secondPageTtl;
        server.Release();
        var config = server.Config("catalog");
        var cache = new McpToolCatalogCache();
        McpClientManager Create(string? user) => new()
        {
            CatalogCache = cache,
            DeferCachedHttp = true,
            CatalogOwner = user is null ? null : ("fixture", user)
        };

        await using (var first = Create(firstUser))
        {
            await first.ConnectAsync([config]);
            await first.EnsureServerReadyAsync(config.Name);
            Assert.Equal(["choose", "next"], first.Tools.Select(tool => tool.Name));
        }
        await using var next = Create(nextUser);
        await next.ConnectAsync([config]);
        await next.WaitForStartupCompletionAsync();
        Assert.Equal(expectedState, Assert.Single(await next.ListStatusesAsync()).StartupState);
    }

    private sealed class GatedMcpServer(WebApplication app) : IAsyncDisposable
    {
        private readonly TaskCompletionSource _release = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public int? SecondPageTtl { get; set; }
        public TaskCompletionSource ClientStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource RequestCancelled { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public McpServerConfig Config(string name) => new()
        {
            Name = name, Transport = "streamableHttp", StartupTimeoutSec = 120,
            Url = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()
        };

        public static async Task<GatedMcpServer> StartAsync()
        {
            var builder = WebApplication.CreateBuilder();
            builder.Logging.ClearProviders();
            builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
            var app = builder.Build();
            var server = new GatedMcpServer(app);
            app.MapPost("/", server.HandleAsync);
            await app.StartAsync();
            return server;
        }

        private async Task HandleAsync(HttpContext context)
        {
            var request = (await JsonNode.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted))!.AsObject();
            ClientStarted.TrySetResult();
            try
            {
                await _release.Task.WaitAsync(context.RequestAborted);
            }
            catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
            {
                RequestCancelled.TrySetResult();
                throw;
            }
            var response = McpFixtureProtocol.Respond(request);
            if (response is null)
            {
                context.Response.StatusCode = StatusCodes.Status202Accepted;
                return;
            }
            if (SecondPageTtl is { } ttl && request["method"]?.GetValue<string>() == "tools/list")
            {
                var result = response["result"]!.AsObject();
                var second = request["params"]?["cursor"]?.GetValue<string>() == "next";
                result["ttlMs"] = second ? ttl : 60000;
                result["cacheScope"] = "private";
                if (second)
                {
                    var tools = result["tools"]!.AsArray();
                    tools[0]!["name"] = "next";
                    var rejected = tools[0]!.DeepClone();
                    rejected["name"] = "invalid_header";
                    rejected["inputSchema"]!["properties"]!["owner"]!["x-mcp-header"] = "invalid header";
                    tools.Add(rejected);
                }
                else
                {
                    result["nextCursor"] = "next";
                }
            }
            context.Response.ContentType = "application/json";
            await context.Response.WriteAsync(response.ToJsonString(), context.RequestAborted);
        }

        public void Release() => _release.TrySetResult();
        public ValueTask DisposeAsync() => app.DisposeAsync();
    }
}
