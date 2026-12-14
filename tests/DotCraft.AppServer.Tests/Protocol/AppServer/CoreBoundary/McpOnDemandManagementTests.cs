using System.Collections.Concurrent;
using System.IO.Pipelines;
using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Mcp;
using Contract = DotCraft.Protocol.AppServer;
using Microsoft.Extensions.AI;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using Xunit;
using AppServerMethodNames = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class McpOnDemandManagementTests
{
    private const string BoardUri = "board://items/current";
    private int _resourceListings;

    [Theory]
    [InlineData("toolsAndAuthOnly", 0)]
    [InlineData("full", 1)]
    public async Task StatusList_OpensOnlyTheRequestedPageAndReleasesIt(string detail, int expectedListings)
    {
        var result = await RequestBoardAsync(AppServerMethodNames.McpServerStatusList, new { cursor = "1", limit = 1, detail });

        Assert.Equal("2", result.GetProperty("nextCursor").GetString());
        var status = Assert.Single(result.GetProperty("data").EnumerateArray());
        Assert.Equal("board", status.GetProperty("name").GetString());
        Assert.Equal("ready", status.GetProperty("startupState").GetString());
        Assert.True(status.GetProperty("tools").TryGetProperty("echo", out _));
        Assert.Equal(expectedListings, _resourceListings);
        Assert.Equal(expectedListings, status.GetProperty("resources").GetArrayLength());
    }

    [Fact]
    public async Task StatusList_FiltersByRuntimeNameBeforeOpeningConnections()
    {
        var result = await RequestBoardAsync(AppServerMethodNames.McpServerStatusList,
            new { serverName = "board", limit = 1, detail = "toolsAndAuthOnly" });

        var status = Assert.Single(result.GetProperty("data").EnumerateArray());
        Assert.Equal("board", status.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("nextCursor").ValueKind);
    }

    [Fact]
    public async Task ResourceRead_OpensOnlyTheNamedServerAndReleasesIt()
    {
        var result = await RequestBoardAsync(AppServerMethodNames.McpServerResourceRead, new { server = "board", uri = BoardUri });

        var content = Assert.Single(result.GetProperty("contents").EnumerateArray());
        Assert.Equal(BoardUri, content.GetProperty("uri").GetString());
        Assert.Equal("current items", content.GetProperty("text").GetString());
        Assert.Equal(0, _resourceListings);
    }

    [Fact]
    public async Task ThreadStatusList_WaitsOnlyForTheRequestedPage()
    {
        await using var runtime = new TestThreadMcpRuntime();
        await runtime.ConnectAsync();
        await using var transport = new InMemoryTransport();
        var pending = ThreadStatusAsync(runtime, transport,
            new { threadId = "thread", cursor = "1", limit = 1, detail = "toolsAndAuthOnly" });
        runtime.ReviewStartup.SetResult();

        var result = Assert.IsType<Contract.McpServerStatusListResult>(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        var status = Assert.Single(result.Data.Value!);
        Assert.Equal("review", status.Name.Value);
        Assert.Equal("show", Assert.Single(status.Tools.Value!).Key);
    }

    [Fact]
    public async Task ThreadStatusList_ReturnsAuthFailureForTheNamedServerWithoutWaitingForOthers()
    {
        await using var runtime = new TestThreadMcpRuntime();
        await runtime.ConnectAsync();
        await using var transport = new InMemoryTransport();
        var pending = ThreadStatusAsync(runtime, transport,
            new { threadId = "thread", serverName = "REVIEW", detail = "full" });
        runtime.ReviewStartup.SetException(new McpAuthenticationRequiredException(true));

        var result = Assert.IsType<Contract.McpServerStatusListResult>(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        var status = Assert.Single(result.Data.Value!);
        Assert.Equal("notLoggedIn", status.AuthStatus.Value);
        Assert.Equal("reauthenticationRequired", status.FailureReason.Value);
    }

    private static Task<object?> ThreadStatusAsync(
        TestThreadMcpRuntime runtime, InMemoryTransport transport, object parameters)
    {
        const string method = AppServerMethodNames.McpServerStatusList;
        var table = new AppServerMethodTable();
        var manager = runtime.Manager;
        new McpRequestHandler(manager, new AppServerMcpConfigService(null, manager, null, null, null),
            transport, null, null, null, runtime, null).RegisterMethods(table);
        Assert.True(table.TryGet(method, out var invoke));
        return invoke(InMemoryTransport.BuildRequest(method, parameters), CancellationToken.None);
    }

    private async Task<JsonElement> RequestBoardAsync(string method, object parameters)
    {
        var requests = new Pipe();
        var responses = new Pipe();
        await using var transport = new StreamServerTransport(
            requests.Reader.AsStream(), responses.Writer.AsStream(), "board", loggerFactory: null);
        await using var server = McpServer.Create(transport, new McpServerOptions
        {
            Handlers = new McpServerHandlers
            {
                ListResourcesHandler = (_, _) =>
                {
                    Interlocked.Increment(ref _resourceListings);
                    return ValueTask.FromResult(new ListResourcesResult
                    {
                        Resources = [new Resource { Name = "items", Uri = BoardUri }]
                    });
                },
                ListResourceTemplatesHandler = (_, _) => ValueTask.FromResult(new ListResourceTemplatesResult()),
                ReadResourceHandler = (request, _) => ValueTask.FromResult(new ReadResourceResult
                {
                    Contents = [new TextResourceContents { Uri = request.Params!.Uri, Text = "current items" }]
                })
            }
        }, loggerFactory: null, serviceProvider: null);
        var serving = server.RunAsync();
        await using var input = requests.Writer.AsStream();
        await using var output = responses.Reader.AsStream();
        var opened = new ConcurrentQueue<string>();
        Task? clientClosed = null;
        await using var workspace = new McpClientManager(async (config, ct) =>
        {
            opened.Enqueue(config.Name);
            if (config.Name != "board")
                throw new InvalidOperationException("Unrequested server");
            var client = await McpClient.CreateAsync(new StreamClientTransport(input, output, loggerFactory: null),
                cancellationToken: ct);
            clientClosed = client.Completion;
            return new McpConnectionResult(client, [AIFunctionFactory.Create(() => "ok", "echo")], ProtocolClient: client);
        });
        await workspace.ConfigureWorkspaceAsync([
            new() { Name = "archive", Command = "archive" },
            new() { Name = "board", Command = "board" },
            new() { Name = "calendar", Command = "calendar" }
        ]);
        using var harness = new AppServerTestHarness(mcpClientManager: workspace);
        await harness.InitializeAsync();
        await harness.ExecuteRequestAsync(harness.BuildRequest(method, parameters));
        using var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);

        Assert.Equal("board", Assert.Single(opened));
        Assert.All(await workspace.ListStatusesAsync(), status => Assert.Equal("idle", status.StartupState));
        Assert.NotNull(clientClosed);
        await clientClosed.WaitAsync(TimeSpan.FromSeconds(5));
        await input.DisposeAsync();
        await serving.WaitAsync(TimeSpan.FromSeconds(5));
        return response.RootElement.GetProperty("result").Clone();
    }
}
