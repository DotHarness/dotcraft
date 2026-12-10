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
    public async Task PreSamplingCompactionFailure_ThenPreSamplingInterruption_PreservesBothInputsInOrder()
    {
        await using var factory = CreateFactory(configure: config =>
        {
            config.Compaction.ContextWindow = 200_000;
            config.Compaction.MaxConsecutiveFailures = 3;
            config.AgentInterruptMessageEnabled = true;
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

        _provider.FailCompactionForModel = "gpt-test";
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-three-failed-pre-sampling")]));
        Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(thread.Id)).Turns[^1].Status);

        var compactEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _provider.FailCompactionForModel = null;
        _provider.BeforeNextCompact = async ct =>
        {
            compactEntered.TrySetResult();
            await Task.Delay(Timeout.Infinite, ct);
        };

        var interruptedRun = DrainAsync(service.SubmitInputAsync(
            thread.Id,
            [new TextContent("turn-four-interrupted-pre-sampling")]));
        await compactEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var activeTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        await service.CancelTurnAsync(thread.Id, activeTurn.Id);
        await interruptedRun.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(TurnStatus.Cancelled, (await service.GetThreadAsync(thread.Id)).Turns[^1].Status);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-five-resume")]));

        var latestTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        Assert.Equal(TurnStatus.Completed, latestTurn.Status);
        Assert.DoesNotContain(
            await ReadRecordsAsync(thread.Id),
            record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
        var finalRequest = _provider.Requests[^1];
        Assert.Contains("encrypted-test", finalRequest);
        var failedIndex = finalRequest.IndexOf("turn-three-failed-pre-sampling", StringComparison.Ordinal);
        var interruptedIndex = finalRequest.IndexOf("turn-four-interrupted-pre-sampling", StringComparison.Ordinal);
        var resumedIndex = finalRequest.IndexOf("turn-five-resume", StringComparison.Ordinal);
        Assert.True(failedIndex >= 0, "Expected prior pre-sampling failed input to remain in provider history.");
        Assert.True(interruptedIndex > failedIndex, "Expected interrupted turn input after prior failed input.");
        Assert.True(resumedIndex > interruptedIndex, "Expected resumed turn input after interrupted turn input.");
    }

    [Fact]
    public async Task PreTurnAutoCompactionSuccess_ThenPreSamplingFailure_PreservesNewNativeGenerationWithoutProtocolReturn()
    {
        await using var factory = CreateFactory(configure: config =>
        {
            config.Compaction.ContextWindow = 200_000;
            config.Compaction.AutoCompactBufferTokens = 115_000;
            config.Compaction.ManualCompactBufferTokens = 110_000;
            config.Compaction.MaxConsecutiveFailures = 3;
        });
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace,
            ChannelName = "test",
            UserId = "user"
        });

        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-one-high-usage")]));
        var requestsBeforeTurnTwo = _provider.Requests.Count;

        // PreTurn compaction succeeds and records an automatic compacted notice on turn_002;
        // then the oversized new user input triggers pre-sampling compaction, which fails before sampling.
        _provider.BeforeNextCompact = _ =>
        {
            _provider.BeforeNextCompact = _ => throw new IOException("second compaction unavailable");
            return Task.CompletedTask;
        };
        var oversizedInput = "oversized-turn-two " + string.Concat(Enumerable.Repeat("word ", 135_000));
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent(oversizedInput)]));

        var failedTurn = (await service.GetThreadAsync(thread.Id)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        Assert.Equal(requestsBeforeTurnTwo, _provider.Requests.Count);
        Assert.Contains(
            failedTurn.Items,
            item => item is { Type: ItemType.SystemNotice, Payload: SystemNoticePayload { Kind: "compacted", Trigger: "auto" } });
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);

        var manualResult = await service.CompactThreadAsync(thread.Id);
        Assert.Equal("partial", manualResult.Outcome);
        Assert.DoesNotContain(
            await ReadRecordsAsync(thread.Id),
            record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
        var manualCompactInput = JsonSerializer.Serialize(_provider.Compactions[^1].Input);
        Assert.Contains("encrypted-test", manualCompactInput);
        Assert.Contains("oversized-turn-two", manualCompactInput);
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
