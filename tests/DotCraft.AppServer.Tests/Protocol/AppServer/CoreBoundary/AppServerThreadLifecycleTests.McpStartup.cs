using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Memory;
using DotCraft.Modules;
using DotCraft.Persistence;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using Xunit;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerThreadLifecycleTests
{
    [Theory]
    [InlineData(Methods.ThreadFork)]
    [InlineData(Methods.WorktreeCreateAndStart)]
    [InlineData(Methods.WorktreeCreateAndFork)]
    public async Task Creation_DeliversEarlyMcpMeasurementForDestinationAfterStarted(string method)
    {
        var workspace = _h.Identity.WorkspacePath;
        if (method != Methods.ThreadFork)
            InitializeGitWorkspace(workspace);
        var craft = Path.Combine(workspace, ".craft");
        using var database = new WorkspaceStateDatabase(craft);
        await using var store = new ThreadStore(craft, database);
        await using var factory = new AgentFactory(craft, workspace, _h.Monitor.Current, new MemoryStore(craft),
            new SkillsLoader(craft), new AutoApproveApprovalService(), null,
            chatClientRegistry: TestModelProviderRegistry.Create(), toolSources: []);
        await using var sessions = new SessionService(factory, factory.CreateDefaultAgent(),
            new SessionPersistenceService(store), new SessionGate());
        var handler = new AppServerRequestHandler(sessions, _h.Connection, _h.Transport,
            new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
            {
                WorkspaceCraftPath = craft, HostWorkspacePath = workspace, AppConfigMonitor = _h.Monitor
            });

        object parameters = method switch
        {
            Methods.ThreadFork => new { threadId = (await sessions.CreateThreadAsync(_h.Identity)).Id },
            Methods.WorktreeCreateAndFork => new
            {
                sourceThreadId = (await sessions.CreateThreadAsync(_h.Identity)).Id, copyDirtyChanges = false
            },
            _ => new { identity = _h.Identity, copyDirtyChanges = false }
        };
        sessions.ThreadCreatedForBroadcast = thread => _h.Connection.QueueMcpStatus(_h.Transport, thread.Id, new()
        {
            Name = "board", StartupState = "ready", StartupDurationMs = 17
        });

        try
        {
            await handler.HandleRequestAsync(_h.BuildRequest(method, parameters), default);
            await _h.Connection.CompleteThreadNotificationsAsync();

            using var response = await _h.Transport.ReadNextSentAsync();
            CoreAppServerTestHarness.AssertIsSuccessResponse(response);
            var destination = response.RootElement.GetProperty("result").GetProperty("thread").GetProperty("id").GetString();
            using var started = await _h.Transport.ReadNextSentAsync();
            CoreAppServerTestHarness.AssertIsNotification(started, Methods.ThreadStarted);
            using var notification = Assert.Single(_h.Transport.DrainSent());
            CoreAppServerTestHarness.AssertIsNotification(notification, Methods.McpServerStartupStatusUpdated);
            var update = notification.RootElement.GetProperty("params");
            Assert.Equal(destination, update.GetProperty("threadId").GetString());
            Assert.Equal(17, update.GetProperty("durationMs").GetInt64());
        }
        finally
        {
            _h.Connection.MarkClosed();
        }
    }
}
