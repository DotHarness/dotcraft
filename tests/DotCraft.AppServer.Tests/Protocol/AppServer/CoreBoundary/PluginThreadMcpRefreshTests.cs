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

public sealed class PluginThreadMcpRefreshTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"plugin-thread-mcp-{Guid.NewGuid():N}");
    private string CraftPath => Path.Combine(_root, ".craft");

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task PluginChange_ReleasesMcpConnectionsAndNotifiesClients(bool deletedProvider)
    {
        var pluginRoot = Path.Combine(CraftPath, "plugins", "fixture");
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), """
            {"schemaVersion":1,"id":"fixture","version":"1.0.0","displayName":"Fixture","capabilities":["mcp"],"mcpServers":"./.mcp.json"}
            """);
        File.WriteAllText(Path.Combine(pluginRoot, ".mcp.json"), JsonSerializer.Serialize(new
        {
            mcpServers = new
            {
                state = new { command = "dotnet", arguments = new[] { McpFixtureProcess.AssemblyPath, "stateful" }, cwd = _root }
            }
        }));
        var config = AppConfigTestFactory.CreateOpenAI();
        config.GlobalConfigPath = Path.Combine(_root, "user-data", "config.json");
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Off;
        await using var workspace = new McpClientManager();
        var servers = PluginMcpServerResolver.LoadEffectiveServers(config, _root, CraftPath, out _);
        var server = Assert.Single(servers);
        await workspace.ConfigureWorkspaceAsync(servers);
        var skills = new SkillsLoader(CraftPath);
        var memory = new MemoryStore(CraftPath);
        var registry = TestModelProviderRegistry.Create();
        var approval = new AutoApproveApprovalService();
        await using var factory = new AgentFactory(CraftPath, _root, config, memory, skills, approval, null,
            runtimeContext: new AgentRuntimeContext
            {
                Config = config, WorkspacePath = _root, BotPath = CraftPath,
                MemoryStore = memory, SkillsLoader = skills, ContextPageManager = new ContextPageManager(),
                ApprovalService = approval, ChatClientRegistry = registry, McpClientManager = workspace
            }, chatClientRegistry: registry);
        using var database = new WorkspaceStateDatabase(CraftPath);
        await using var store = new ThreadStore(CraftPath, database);
        await using var sessions = new SessionService(factory, null, new SessionPersistenceService(store), new SessionGate());
        var thread = await sessions.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _root, ChannelName = "appserver", UserId = "test"
        });
        var manager = (await sessions.GetEffectiveMcpRuntimeAsync(thread.Id))!;
        var result = await manager.CallToolAsync(server.Name, "state");
        var pid = JsonSerializer.SerializeToElement(result.StructuredContent).GetProperty("pid").GetInt32();
        using var process = Process.GetProcessById(pid);
        SessionThread? healthyThread = null;
        Process? healthyProcess = null;
        if (deletedProvider)
        {
            var originalProvider = config.ProviderId;
            config.Providers["healthy"] = config.Providers[originalProvider];
            config.ProviderPreferences["healthy"] = new ModelPreference
            {
                Model = config.ProviderPreferences[originalProvider].Model
            };
            config.ProviderId = "healthy";
            healthyThread = await sessions.CreateThreadAsync(new SessionIdentity
            {
                WorkspacePath = _root, ChannelName = "appserver", UserId = "test"
            });
            var healthyManager = (await sessions.GetEffectiveMcpRuntimeAsync(healthyThread.Id))!;
            var healthyState = await healthyManager.CallToolAsync(server.Name, "state");
            healthyProcess = Process.GetProcessById(
                JsonSerializer.SerializeToElement(healthyState.StructuredContent).GetProperty("pid").GetInt32());
            config.Providers.Remove(originalProvider);
            sessions.InvalidateThreadAgents();
        }
        using var healthyProcessHandle = healthyProcess;
        var monitor = new AppConfigMonitor(config);
        var connection = new AppServerConnection();
        connection.TryMarkInitialized(new ClientConnectionInfo { Name = "test", Version = "1" },
            new ClientConnectionCapabilities());
        connection.MarkClientReady();
        await using var transport = new InMemoryTransport();
        var handler = new AppServerRequestHandler(sessions, connection, transport,
            new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
            {
                ServerVersion = "test", WorkspaceCraftPath = CraftPath, HostWorkspacePath = _root,
                SkillsLoader = skills, MemoryStore = memory, AppConfigMonitor = monitor,
                McpClientManager = workspace,
                PluginInstallations = new PluginInstallationManager(
                    DotCraftPaths.Create(_root, CraftPath), monitor, sessions, skills, mcp: workspace)
            });
        var request = deletedProvider
            ? InMemoryTransport.BuildRequest(Contract.AppServerMethodNames.PluginSetEnabled, new { id = "fixture", enabled = false }, 1)
            : InMemoryTransport.BuildRequest(Contract.AppServerMethodNames.PluginRemove, new { id = "fixture" }, 1);
        var response = await handler.HandleRequestAsync(request, default);
        if (response != null)
            await transport.WriteMessageAsync(AppServerRequestHandler.BuildResponse(request.Id, response));
        using var sent = await transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(sent);
        Assert.Equal("applied", sent.RootElement.GetProperty("result").GetProperty("outcome").GetString());
        using var notification = await transport.ReadNextSentAsync();
        Assert.Equal(Contract.AppServerMethodNames.PluginSnapshotUpdated,
            notification.RootElement.GetProperty("method").GetString());
        Assert.Equal(deletedProvider, Directory.Exists(pluginRoot));
        await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(15));
        Assert.Empty((await sessions.GetEffectiveMcpRuntimeAsync(thread.Id))!.Tools);
        var snapshotThreadId = thread.Id;
        if (healthyThread is not null)
        {
            await healthyProcessHandle!.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(15));
            snapshotThreadId = healthyThread.Id;
        }
        var snapshot = await sessions.GetEffectiveToolSnapshotAsync(snapshotThreadId);
        Assert.DoesNotContain(snapshot.Registrations.Values, tool => tool.Definition.Id.Kind == DotCraft.Tools.ToolSourceKind.Mcp);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
