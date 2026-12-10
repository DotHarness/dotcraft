using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    [Fact]
    public async Task PreSamplingCompactionFailure_ManualCompactBypassesTrippedBreakerAndPreservesNativeHistory()
    {
        await using var factory = CreateFactory(configure: config =>
        {
            config.Compaction.ContextWindow = 200_000;
            config.Compaction.MaxConsecutiveFailures = 1;
        });
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace,
            ChannelName = "test",
            UserId = "user"
        });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-one-input")]));
        await CompactAsync(service, thread.Id);
        Assert.Single(_provider.Compactions);

        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-two-high-usage")]));
        var requestsBeforeFailure = _provider.Requests.Count;

        _provider.FailCompactionForModel = "gpt-test";
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-three-blocked-pre-sampling")]));

        var failedTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        Assert.Equal(requestsBeforeFailure, _provider.Requests.Count);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);


        _provider.FailCompactionForModel = null;
        var manualResult = await service.CompactThreadAsync(thread.Id);
        Assert.Equal("partial", manualResult.Outcome);
        Assert.Equal(3, _provider.Compactions.Count);

        var secondCompactInput = JsonSerializer.Serialize(_provider.Compactions[^1].Input);
        Assert.Contains("encrypted-test", secondCompactInput);
        Assert.Contains("turn-three-blocked-pre-sampling", secondCompactInput);
        Assert.DoesNotContain(
            await ReadRecordsAsync(thread.Id),
            record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
    }

    [Fact]
    public async Task PreSamplingCompactionFailure_NextResponsesTurnPreservesNativeCompactedHistoryWithoutProtocolReturn()
    {
        await using var factory = CreateFactory(configure: config =>
        {
            config.Compaction.ContextWindow = 200_000;
            config.Compaction.MaxConsecutiveFailures = 1;
        });
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace,
            ChannelName = "test",
            UserId = "user"
        });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-one-input")]));
        await CompactAsync(service, thread.Id);

        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-two-high-usage")]));
        var requestsBeforeFailure = _provider.Requests.Count;

        _provider.FailCompactionForModel = "gpt-test";
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-three-failed-pre-sampling")]));

        var failedTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        Assert.Equal(requestsBeforeFailure, _provider.Requests.Count);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);

        // Next turn succeeds once compaction recovers: native compacted generation is preserved without protocol_return.
        _provider.FailCompactionForModel = null;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-four-recovery")]));

        var latestTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        Assert.Equal(TurnStatus.Completed, latestTurn.Status);
        Assert.DoesNotContain(
            await ReadRecordsAsync(thread.Id),
            record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        Assert.Contains("turn-four-recovery", _provider.Requests[^1]);
    }

    [Fact]
    public async Task ManualCompaction_ProjectsForeignReasoningHistoryWithExplicitThreadOrigin()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace,
            ChannelName = "test",
            UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("initial-question")]));

        // Append a foreign-origin reasoning-only assistant message to persisted neutral history.
        // Without explicit ProviderMessageOrigin projection, PrepareProviderVisibleHistory retains
        // the empty-after-projection message while OpenAIResponsesProviderHistoryRuntime drops it.
        var foreignReasoning = new ChatMessage(ChatRole.Assistant, [new TextReasoningContent("hidden") { ProtectedData = "opaque-anthropic-sig" }]);
        ProviderMessageProjection.Stamp(
            foreignReasoning,
            new ProviderMessageOrigin("anthropic", ModelProviderProtocols.Anthropic, "claude-test"));
        var persistence = new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft")));
        var loaded = await service.GetThreadAsync(thread.Id);
        var existingHistory = await persistence.LoadModelHistoryAsync(thread.Id, CancellationToken.None);
        var syntheticTurn = new SessionTurn
        {
            Id = "turn_002",
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = loaded.Turns[^1].StartedAt.AddSeconds(1),
            CompletedAt = loaded.Turns[^1].StartedAt.AddSeconds(2)
        };
        loaded.Turns.Add(syntheticTurn);
        await persistence.CommitTurnAsync(
            new TurnPersistenceCommit(
                loaded,
                syntheticTurn,
                [new ChatMessage(ChatRole.User, "foreign-turn"), foreignReasoning, new ChatMessage(ChatRole.Assistant, "visible-reply")],
                Compaction: null),
            CancellationToken.None);

        var reloadedService = CreateService(factory);
        await reloadedService.ResumeThreadAsync(thread.Id);
        var compactResult = await reloadedService.CompactThreadAsync(thread.Id);
        Assert.Equal("partial", compactResult.Outcome);
        var compactInput = JsonSerializer.Serialize(_provider.Compactions.Single().Input);
        Assert.Contains("visible-reply", compactInput);
        Assert.DoesNotContain("opaque-anthropic-sig", compactInput);
        Assert.True(existingHistory.Count > 0);
    }
}
