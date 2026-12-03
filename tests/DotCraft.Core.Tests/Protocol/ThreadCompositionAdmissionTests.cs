using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Persistence;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ThreadCompositionAdmissionTests
{
    [Fact]
    public async Task AnExplicitThreadCannotBeReplacedOrForkedIntoAnOrdinaryThread()
    {
        var workspace = Path.Combine(Path.GetTempPath(), "thread-composition-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(workspace);
        try
        {
            using var database = new WorkspaceStateDatabase(workspace);
            await using var store = new ThreadStore(workspace, database);
            await using var factory = new AgentFactory(
                workspace, workspace, AppConfigTestFactory.CreateOpenAI(),
                new MemoryStore(workspace), new SkillsLoader(workspace), new AutoApproveApprovalService(),
                blacklist: null, chatClientRegistry: TestModelProviderRegistry.Create(), toolSources: []);
            await using var service = new SessionService(
                factory, factory.CreateDefaultAgent(), new SessionPersistenceService(store), new SessionGate());
            var identity = new SessionIdentity { ChannelName = "test", UserId = "player", WorkspacePath = workspace };

            var thread = await service.CreateThreadAsync(identity, composition: new ThreadComposition { SystemPrompt = "Game narrator." });

            await Assert.ThrowsAsync<InvalidOperationException>(() => service.CreateThreadAsync(identity, threadId: thread.Id));
            await Assert.ThrowsAsync<InvalidOperationException>(() => service.ForkThreadAsync(thread.Id));
            await Assert.ThrowsAsync<ArgumentException>(() => service.UpdateThreadConfigurationAsync(
                thread.Id, new ThreadConfiguration { OverrideBasePrompt = true, RoleInstructions = "Replace the game prompt." }));

            await service.UpdateThreadConfigurationAsync(thread.Id, new ThreadConfiguration { ApprovalPolicy = ApprovalPolicy.Deny });
            var restored = await store.LoadThreadAsync(thread.Id);
            Assert.NotNull(restored);
            Assert.Equal("Game narrator.", restored.Composition?.SystemPrompt);
            Assert.Equal(ApprovalPolicy.Deny, restored.Configuration?.ApprovalPolicy);
            Assert.Single(await store.LoadIndexAsync());
        }
        finally
        {
            if (Directory.Exists(workspace))
                Directory.Delete(workspace, recursive: true);
        }
    }
}
