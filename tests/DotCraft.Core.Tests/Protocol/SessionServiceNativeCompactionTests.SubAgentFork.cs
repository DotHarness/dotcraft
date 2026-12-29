using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    [Theory]
    [InlineData(false, false, false)]
    [InlineData(false, true, false)]
    [InlineData(true, false, false)]
    [InlineData(true, true, false)]
    [InlineData(false, false, true)]
    public async Task FullHistorySubAgent_KeepsNativePrefixAndCompactionState(
        bool compactParent, bool ephemeralChild, bool lite)
    {
        string childId;
        string[] forkPrefix = [];
        await using (var factory = CreateFactory())
        {
            if (lite)
            {
                _provider.AdvertisedUseResponsesLite = true;
                var context = factory.RuntimeContext;
                await ModelProviderCatalog.FetchAsync(context.Config, context.ChatClientRegistry.RuntimeResolver,
                    refreshStrategy: ModelCatalogRefreshStrategy.Online);
            }
            var service = CreateService(factory);
            var identity = new SessionIdentity
            {
                WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
            };
            var parent = await service.CreateThreadAsync(identity);
            _provider.ReasoningNextResponse = true;
            _provider.ToolNextResponse = true;
            await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("parent task")]));
            if (compactParent)
                await CompactAsync(service, parent.Id);
            _provider.InputTokensNextResponse = 1_000;
            await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("before delegation")]));

            SessionThread? child = null;
            _provider.BeforeNextResponse = async ct =>
            {
                using var request = JsonDocument.Parse(_provider.Requests[^1]);
                forkPrefix = GetCanonicalInput(request.RootElement).Select(item => item.GetRawText()).ToArray();
                var snapshot = Assert.IsType<PromptRequestSnapshot>(
                    service.TryGetLastPromptRequestSnapshot(parent.Id));
                child = await service.CreateThreadAsync(identity, parent.Configuration,
                    source: ThreadSource.ForSubAgent(new SubAgentThreadSource
                    {
                        ParentThreadId = parent.Id,
                        ParentTurnId = parent.Turns[^1].Id,
                        RootThreadId = parent.Id,
                        Depth = 1,
                        AgentPath = "/root/inspect",
                        TaskName = "inspect",
                        ForkTurns = "all"
                    }), ephemeral: ephemeralChild);
                child.Turns.Add(new SessionTurn
                {
                    Id = parent.Turns[^1].Id,
                    ThreadId = child.Id,
                    Status = TurnStatus.Completed,
                    StartedAt = DateTimeOffset.UtcNow,
                    CompletedAt = DateTimeOffset.UtcNow
                });
                child.TurnSequenceHighWatermark = parent.TurnSequenceHighWatermark;
                Assert.True(await ((INativeSubAgentForkMaterializationService)service)
                    .MaterializeNativeSubAgentForkAsync(parent, child, snapshot.Messages, ct));
            };
            await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("delegate inspection")]));
            Assert.NotNull(child);
            childId = child.Id;

            await DrainAsync(service.SubmitInputAsync(childId, [new TextContent("inspect-child")]));
            AssertForkPrefix(_provider.Requests[^1], forkPrefix, compactParent);
            var childSnapshot = Assert.IsType<PromptRequestSnapshot>(service.TryGetLastPromptRequestSnapshot(childId));
            Assert.Equal(compactParent, Assert.IsType<OpaqueProviderHistorySnapshot>(childSnapshot.ProviderHistory).IsNativeCompacted);

            await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("parent-only-after-fork")]));
            Assert.DoesNotContain("inspect-child", _provider.Requests[^1]);
            using var parentRequest = JsonDocument.Parse(_provider.Requests[^1]);
            Assert.Equal(forkPrefix, GetCanonicalInput(parentRequest.RootElement)
                .Take(forkPrefix.Length).Select(item => item.GetRawText()));

            if (ephemeralChild)
            {
                await DrainAsync(service.SubmitInputAsync(childId, [new TextContent("continue-child")]));
                AssertForkPrefix(_provider.Requests[^1], forkPrefix, compactParent);
            }
        }

        if (!ephemeralChild)
        {
            await using var coldFactory = CreateFactory();
            var coldService = CreateService(coldFactory);
            await coldService.ResumeThreadAsync(childId);
            await DrainAsync(coldService.SubmitInputAsync(childId, [new TextContent("continue-child")]));
            AssertForkPrefix(_provider.Requests[^1], forkPrefix, compactParent);
            var snapshot = Assert.IsType<PromptRequestSnapshot>(coldService.TryGetLastPromptRequestSnapshot(childId));
            Assert.Equal(compactParent, Assert.IsType<OpaqueProviderHistorySnapshot>(snapshot.ProviderHistory).IsNativeCompacted);
            var childNeutralHistory = await new ThreadStore(Path.Combine(_workspace, ".craft"))
                .LoadModelHistoryAsync(childId, CancellationToken.None);
            Assert.Single(childNeutralHistory, message => message.Text.Contains("parent task", StringComparison.Ordinal));
            Assert.Single(childNeutralHistory, message => message.Text.Contains("before delegation", StringComparison.Ordinal));
        }
    }

    [Fact]
    public async Task FullHistorySubAgent_SpawnedDuringFirstAutoCompactingTurn_DoesNotDuplicateNeutralHistory()
    {
        await using var factory = CreateFactory(configure: config => config.Compaction.ContextWindow = 200_000);
        var service = CreateService(factory);
        var identity = new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        };
        var parent = await service.CreateThreadAsync(identity);
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("first-parent-turn")]));
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("second-parent-turn")]));

        SessionThread? child = null;
        _provider.BeforeNextResponse = async ct =>
        {
            var snapshot = Assert.IsType<PromptRequestSnapshot>(service.TryGetLastPromptRequestSnapshot(parent.Id));
            child = await service.CreateThreadAsync(identity, parent.Configuration,
                source: ThreadSource.ForSubAgent(new SubAgentThreadSource
                {
                    ParentThreadId = parent.Id,
                    ParentTurnId = parent.Turns[^1].Id,
                    RootThreadId = parent.Id,
                    Depth = 1,
                    AgentPath = "/root/inspect",
                    TaskName = "inspect",
                    ForkTurns = "all"
                }));
            child.Turns.Add(new SessionTurn
            {
                Id = parent.Turns[^1].Id,
                ThreadId = child.Id,
                Status = TurnStatus.Completed,
                StartedAt = DateTimeOffset.UtcNow,
                CompletedAt = DateTimeOffset.UtcNow
            });
            child.TurnSequenceHighWatermark = parent.TurnSequenceHighWatermark;
            Assert.True(await ((INativeSubAgentForkMaterializationService)service)
                .MaterializeNativeSubAgentForkAsync(parent, child, snapshot.Messages, ct));
        };
        await DrainAsync(service.SubmitInputAsync(parent.Id, [new TextContent("delegate-during-first-compact")]));

        Assert.Single(_provider.Compactions);
        Assert.NotNull(child);
        var childNeutralHistory = await new ThreadStore(Path.Combine(_workspace, ".craft"))
            .LoadModelHistoryAsync(child!.Id, CancellationToken.None);
        Assert.Single(childNeutralHistory, message => message.Text.Contains("first-parent-turn", StringComparison.Ordinal));
        Assert.Single(childNeutralHistory, message => message.Text.Contains("second-parent-turn", StringComparison.Ordinal));
        Assert.Single(childNeutralHistory, message => message.Text.Contains("delegate-during-first-compact", StringComparison.Ordinal));
    }

    private static IEnumerable<JsonElement> GetCanonicalInput(JsonElement request)
    {
        var input = request.GetProperty("input");
        return input.EnumerateArray().Skip(input[0].GetProperty("type").GetString() == "additional_tools" ? 2 : 1);
    }

    private static void AssertForkPrefix(string request, string[] prefix, bool compactParent)
    {
        using var document = JsonDocument.Parse(request);
        Assert.Equal(prefix, GetCanonicalInput(document.RootElement).Take(prefix.Length).Select(item => item.GetRawText()));
        Assert.Contains(compactParent ? "encrypted-test" : "old-reasoning-cache", request);
        AssertContainsOnce(request, "delegate inspection");
        AssertContainsOnce(request, "inspect-child");
        Assert.DoesNotContain("parent-only-after-fork", request);
    }
}
