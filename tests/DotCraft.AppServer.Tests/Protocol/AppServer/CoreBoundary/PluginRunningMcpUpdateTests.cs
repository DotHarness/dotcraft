using System.Diagnostics;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using DotCraft.Memory;
using DotCraft.Modules;
using DotCraft.Persistence;
using DotCraft.Plugins;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Workspaces;
using Xunit;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class PluginRunningMcpUpdateTests : IDisposable
{
    private const string ServerName = "fixture:server";
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"plugin-running-mcp-{Guid.NewGuid():N}");
    private string CraftPath => Path.Combine(_root, "workspace", ".craft");
    private string Sources => Path.Combine(_root, "sources");
    private string UserData => Path.Combine(_root, "user-data");
    private string Installed => Path.Combine(UserData, "plugins", "fixture");

    [Fact]
    public async Task MarketplaceRefresh_StopsRunningThreadMcpAndReconnectsToNewVersion()
    {
        Directory.CreateDirectory(CraftPath);
        WriteSource("old_tool");
        var config = AppConfigTestFactory.CreateOpenAI();
        config.GlobalConfigPath = Path.Combine(UserData, "config.json");
        config.Plugins.DisableDefaultPluginRegistry = true;
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Off;
        new BuiltInPluginDeployer(Path.GetDirectoryName(Installed)!, [Sources], config.Plugins).Deploy();

        var workspacePath = Path.GetDirectoryName(CraftPath)!;
        await using var workspace = new McpClientManager();
        await workspace.ConfigureWorkspaceAsync(
            PluginMcpServerResolver.LoadEffectiveServers(config, workspacePath, CraftPath, out _));
        var skills = new SkillsLoader(CraftPath);
        var memory = new MemoryStore(CraftPath);
        var registry = TestModelProviderRegistry.Create();
        var approval = new AutoApproveApprovalService();
        await using var factory = new AgentFactory(CraftPath, workspacePath, config, memory, skills, approval, null,
            runtimeContext: new AgentRuntimeContext
            {
                Config = config, WorkspacePath = workspacePath, BotPath = CraftPath,
                MemoryStore = memory, SkillsLoader = skills, ContextPageManager = new ContextPageManager(),
                ApprovalService = approval, ChatClientRegistry = registry, McpClientManager = workspace
            }, chatClientRegistry: registry);
        using var database = new WorkspaceStateDatabase(CraftPath);
        await using var store = new ThreadStore(CraftPath, database);
        await using var sessions = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await sessions.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = workspacePath, ChannelName = "appserver", UserId = "test"
        });
        using var process = Process.GetProcessById(await CallAsync(sessions, thread.Id, "old_tool"));
        WriteSource("new_tool");

        var monitor = new AppConfigMonitor(config);
        var connection = new AppServerConnection();
        connection.TryMarkInitialized(new ClientConnectionInfo { Name = "test", Version = "1" },
            new ClientConnectionCapabilities());
        connection.MarkClientReady();
        await using var transport = new InMemoryTransport();
        var handler = new AppServerRequestHandler(sessions, connection, transport,
            new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
            {
                ServerVersion = "test", WorkspaceCraftPath = CraftPath, HostWorkspacePath = workspacePath,
                SkillsLoader = skills, MemoryStore = memory, AppConfigMonitor = monitor,
                McpClientManager = workspace, BuiltInPluginSourceRoots = [Sources],
                PluginInstallations = new PluginInstallationManager(
                    DotCraftPaths.Create(workspacePath, CraftPath, UserData), monitor, sessions, skills,
                    mcp: workspace, builtInPluginSourceRoots: [Sources])
            });
        var request = InMemoryTransport.BuildRequest(Contract.AppServerMethodNames.MarketplaceRefresh, new { }, 1);
        var response = await handler.HandleRequestAsync(request, default);
        if (response != null)
            await transport.WriteMessageAsync(AppServerRequestHandler.BuildResponse(request.Id, response));
        using var sent = await transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(sent);

        Assert.Empty(sent.RootElement.GetProperty("result").GetProperty("errors").EnumerateArray());
        Assert.True(process.HasExited);
        Assert.Equal("new_tool", File.ReadAllText(Path.Combine(Installed, "tool.txt")));
        await CallAsync(sessions, thread.Id, "new_tool");
    }

    private static async Task<int> CallAsync(SessionService sessions, string threadId, string tool)
    {
        var manager = (await sessions.GetEffectiveMcpRuntimeAsync(threadId))!;
        await manager.EnsureServerReadyAsync(ServerName, CancellationToken.None);
        Assert.Equal([tool], (await manager.GetInventoryAsync(ServerName, CancellationToken.None))!.Tools.Select(t => t.Name));
        var result = await manager.CallToolAsync(ServerName, tool);
        return JsonSerializer.SerializeToElement(result.StructuredContent).GetProperty("pid").GetInt32();
    }

    private void WriteSource(string tool)
    {
        var source = Path.Combine(Sources, "fixture");
        Directory.CreateDirectory(Path.Combine(source, ".craft-plugin"));
        File.WriteAllText(Path.Combine(source, ".craft-plugin", "plugin.json"), """
            {"schemaVersion":1,"id":"fixture","version":"1.0.0","displayName":"Fixture","description":"Fixture.","capabilities":["mcp"],"mcpServers":"./.mcp.json"}
            """);
        File.WriteAllText(Path.Combine(source, "tool.txt"), tool);
        File.WriteAllText(Path.Combine(source, ".mcp.json"), JsonSerializer.Serialize(new
        {
            mcpServers = new
            {
                server = new
                {
                    command = "dotnet",
                    arguments = new[] { McpFixtureProcess.AssemblyPath, "stateful", "legacy", "--tool-name-file", "tool.txt" },
                    cwd = "."
                }
            }
        }));
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
