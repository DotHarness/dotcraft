using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Memory;
using DotCraft.Persistence;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using Xunit;
using Contract = DotCraft.Protocol.AppServer;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

[CollectionDefinition("MCP View launch environment", DisableParallelization = true)]
public sealed class McpViewEnvironmentCollection;

[Collection("MCP View launch environment")]
public sealed partial class McpAppViewLifecycleTests
{
    [Fact]
    public async Task ResumedThread_OpeningSecondCachedAppKeepsFirstViewUsable()
    {
        const string threadId = "thread_apps";
        const string turnId = "turn_apps";
        McpServerConfig[] configs =
        [
            new() { Name = "board", Command = "board" },
            new() { Name = "calendar", Command = "calendar" }
        ];
        await using var servers = new InMemoryMcpServers();
        var cache = new McpToolCatalogCache();

        Directory.CreateDirectory(_tempDir);
        using var database = new WorkspaceStateDatabase(_tempDir);
        await using var store = new ThreadStore(_tempDir, database);
        var now = DateTimeOffset.UtcNow;
        await store.SaveThreadAsync(new SessionThread
        {
            Id = threadId, WorkspacePath = _tempDir, OriginChannel = "appserver", Status = ThreadStatus.Active,
            CreatedAt = now, LastActiveAt = now, Configuration = new ThreadConfiguration { McpServers = configs },
            Turns =
            [
                new SessionTurn
                {
                    Id = turnId, ThreadId = threadId, Status = TurnStatus.Completed, StartedAt = now, CompletedAt = now,
                    Items = [AppResult("board"), AppResult("calendar")]
                }
            ]
        });
        await using var factory = new AgentFactory(_tempDir, _tempDir, AppConfigTestFactory.CreateOpenAI(),
            new MemoryStore(_tempDir), new SkillsLoader(_tempDir), new AutoApproveApprovalService(), null,
            chatClientRegistry: TestModelProviderRegistry.Create(), toolSources: []);
        await using var sessions = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await sessions.GetThreadAsync(threadId);
        var effective = McpServerComposition.Compose(threadId, thread.Configuration!.McpServers, []);
        await using (var warm = new McpClientManager(ConnectAsync) { CatalogCache = cache })
        {
            await warm.ConnectAsync(effective);
            await warm.WaitForStartupCompletionAsync();
        }
        var manager = new McpClientManager(ConnectAsync) { CatalogCache = cache };
        sessions.DebugGetRuntime(threadId)!.McpManager = manager;
        await sessions.ResumeThreadAsync(threadId);
        Assert.Equal(["idle", "idle"], (await manager.ListStatusesAsync()).Select(status => status.StartupState));

        await using var transport = new InMemoryTransport();
        using var handler = new McpAppRequestHandler(sessions, CreateMcpAppConnection(), transport,
            sessions, sessions, sessions, new McpAppTransientContextStore());
        var table = new AppServerMethodTable();
        handler.RegisterMethods(table);
        Assert.True(table.TryGet(Methods.McpAppViewOpen, out var open));
        Assert.True(table.TryGet(Methods.McpAppViewResourceRead, out var read));

        var board = await OpenAsync("board");
        Assert.Contains(await manager.ListStatusesAsync(), status => status.Name == "calendar" && status.StartupState == "idle");
        await OpenAsync("calendar");

        var result = Assert.IsType<Contract.McpAppViewResourceReadResult>(await read(
            InMemoryTransport.BuildRequest(Methods.McpAppViewResourceRead,
                new { viewHandle = board.ViewHandle.Value, uri = "ui://board/show" }), CancellationToken.None));
        Assert.Equal("<p>board</p>", Assert.Single(result.Contents.Value.EnumerateArray()).GetProperty("text").GetString());

        async Task<Contract.McpAppViewOpenResult> OpenAsync(string server) =>
            Assert.IsType<Contract.McpAppViewOpenResult>(await open(
                InMemoryTransport.BuildRequest(Methods.McpAppViewOpen, new { threadId, turnId, itemId = $"item_{server}" }),
                CancellationToken.None));

        SessionItem AppResult(string server) => new()
        {
            Id = $"item_{server}", TurnId = turnId, Type = ItemType.McpToolCall, Status = ItemStatus.Completed,
            CreatedAt = now, CompletedAt = now,
            Payload = new McpToolCallPayload
            {
                Namespace = McpToolNaming.CanonicalNamespace(server), ToolName = "show",
                ProviderFlatName = $"mcp__{server}__show",
                ToolDefinitionId = new ToolDefinitionId(ToolSourceKind.Mcp, server, new SourceToolId("show")).ToString(),
                Server = server, Origin = "thread", SourceToolId = "show", CallId = $"call_{server}",
                Status = "completed", Success = true, McpAppResourceUri = $"ui://{server}/show"
            }
        };

        async Task<McpConnectionResult> ConnectAsync(McpServerConfig config, CancellationToken ct)
        {
            var client = await servers.ConnectAsync(config.Name, AppHandlers(config.Name), ct);
            var (tools, policy) = await McpToolDiscovery.ListAsync(client, ct);
            return new McpConnectionResult(client, tools, ProtocolClient: client, CatalogPolicy: policy);
        }
    }

    private static McpServerHandlers AppHandlers(string server) => new()
    {
        ListToolsHandler = (_, _) => ValueTask.FromResult(new ListToolsResult
        {
            TimeToLive = TimeSpan.FromMinutes(5),
            CacheScope = CacheScope.Public,
            Tools =
            [
                new Tool
                {
                    Name = "show",
                    InputSchema = JsonSerializer.SerializeToElement(new { type = "object" }),
                    Meta = new JsonObject { ["ui"] = new JsonObject { ["resourceUri"] = $"ui://{server}/show" } }
                }
            ]
        }),
        ReadResourceHandler = (request, _) => ValueTask.FromResult(new ReadResourceResult
        {
            Contents =
            [
                new TextResourceContents
                {
                    Uri = request.Params!.Uri, MimeType = McpAppMetadataParser.HtmlMimeType,
                    Text = $"<p>{server}</p>"
                }
            ]
        })
    };
}
