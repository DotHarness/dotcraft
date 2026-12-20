using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceTurnMemoryTests : SessionServiceRuntimeSignalTestBase
{
    [Fact]
    public async Task RunningTurn_RefreshesItsSharedIndexAndSwitchesStoresOnlyOnTheNextTurn()
    {
        var userData = Path.Combine(_tempDir, "user");
        var first = new MemoryStore(Path.Combine(userData, "shared-memory", "first"));
        var second = new MemoryStore(Path.Combine(userData, "shared-memory", "second"));
        File.WriteAllText(first.IndexFilePath, "- [Original](original.md)");
        File.WriteAllText(second.IndexFilePath, "- [Other](other.md)");

        SessionService service = null!;
        SessionThread thread = null!;
        var requests = new List<string>();
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            requests.Add(string.Join('\n', messages.Select(message => message.Text)));
            if (call != 1)
                return new TextContent("done");

            await service.UpdateThreadConfigurationAsync(thread.Id,
                new ThreadConfiguration { SharedMemory = new SharedMemory("second") }, ct);
            File.AppendAllText(first.IndexFilePath, "\n- [Updated](updated.md)");
            return HistoryBoundaryClient.Tool();
        });
        var context = new AgentRuntimeContext
        {
            Config = AppConfigTestFactory.CreateOpenAI(),
            ChatClient = model,
            ChatClientRegistry = TestModelProviderRegistry.Create(),
            WorkspacePath = _tempDir,
            BotPath = _tempDir,
            UserDataPath = userData,
            MemoryStore = new MemoryStore(_tempDir),
            SkillsLoader = new SkillsLoader(_tempDir),
            ContextPageManager = new ContextPageManager(),
            ApprovalService = new AutoApproveApprovalService()
        };
        await using var factory = new AgentFactory(_tempDir, _tempDir, context.Config, context.MemoryStore,
            context.SkillsLoader, context.ApprovalService, blacklist: null, runtimeContext: context, chatClient: model);
        service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        thread = await service.CreateThreadAsync(MakeIdentity(),
            new ThreadConfiguration { SharedMemory = new SharedMemory("first") });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        Assert.Contains("original.md", requests[0]);
        Assert.Contains("updated.md", requests[^1]);
        Assert.DoesNotContain("other.md", requests[^1]);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("next")]));
        Assert.Contains("other.md", requests[^1]);
    }
}
