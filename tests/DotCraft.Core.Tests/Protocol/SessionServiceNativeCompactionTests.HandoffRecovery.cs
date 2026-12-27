using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    [Theory]
    [InlineData(ProviderFailureKind.UsageLimitExceeded, null)]
    [InlineData(ProviderFailureKind.Unauthorized, null)]
    [InlineData(ProviderFailureKind.RateLimitExceeded, null)]
    [InlineData(ProviderFailureKind.RateLimitExceeded, 130_000)]
    public async Task SourceSamplingFailure_BlockedTargetRetriesRespectSourceWindow(
        ProviderFailureKind kind, int? sourceWindow)
    {
        await using var factory = CreateHandoffFactory();
        factory.RuntimeContext.Config.Providers["openai"].StreamMaxRetries = 0;
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        if (sourceWindow is not null)
        {
            var thread = await service.GetThreadAsync(threadId);
            var config = ThreadConfigurationCloner.Clone(thread.Configuration ?? new ThreadConfiguration());
            config.AutoCompactWindow = sourceWindow;
            await service.UpdateThreadConfigurationAsync(threadId, config);
            Assert.Equal(sourceWindow, (await service.GetThreadAsync(threadId)).Configuration?.AutoCompactWindow);
        }

        var clock = new DotCraft.Tests.Providers.RetryTestClock();
        var failure = new ProviderFailure(kind, kind == ProviderFailureKind.Unauthorized ? 401 : 429)
        {
            RetryDeadline = kind == ProviderFailureKind.RateLimitExceeded
                ? ProviderRetryDeadline.FromDelay(TimeSpan.FromMinutes(1), clock)
                : null
        };
        _provider.BeforeNextResponse = _ => Task.FromException(
            new ProviderFailureException(failure, new InvalidOperationException("source rejected")));
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("source-input")]));
        Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);

        var before = _provider.Requests.Count;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        Assert.Null((await service.GetThreadAsync(threadId)).Configuration?.AutoCompactWindow);
        for (var i = 0; i < 2; i++)
        {
            factory.GetOrCreateTokenTracker(threadId).Update(900_000, 0);
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent($"blocked-{i}")]));
            Assert.Equal(before, _provider.Requests.Count);
            Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
        }
        Assert.Empty(_neutral.Requests);

        clock.Advance(TimeSpan.FromMinutes(1));
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-deadline")]));
        Assert.Equal(kind == ProviderFailureKind.RateLimitExceeded ? before + 1 : before, _provider.Requests.Count);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CancelDuringSourceRetry_SwitchSkipsHandoffUntilDeadline(bool transportFallback)
    {
        await using var factory = CreateHandoffFactory();
        factory.RuntimeContext.Config.Providers["openai"].StreamMaxRetries = transportFallback ? 0 : 1;
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        var waiting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _provider.BeforeNextResponse = _ =>
        {
            if (transportFallback)
            {
                ModelStreamAttemptRuntimeScope.Current!.SwitchToFallbackTransport = () =>
                {
                    waiting.SetResult();
                    return true;
                };
            }
            var failure = new ProviderFailure(ProviderFailureKind.RateLimitExceeded, 429,
                ServerRetryAfter: TimeSpan.FromMinutes(1));
            throw new ProviderFailureException(failure, new InvalidOperationException("throttled"));
        };

        async Task RunSourceAsync()
        {
            await foreach (var evt in service.SubmitInputAsync(threadId, [new TextContent("source-input")]))
            {
                if (evt.SystemEventPayload?.Kind == "streamError")
                {
                    Assert.False(transportFallback);
                    waiting.SetResult();
                }
            }
        }

        var run = RunSourceAsync();
        await waiting.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var turn = (await service.GetThreadAsync(threadId)).Turns[^1];
        await service.CancelTurnAsync(threadId, turn.Id);
        await run.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(TurnStatus.Cancelled, (await service.GetThreadAsync(threadId)).Turns[^1].Status);

        var before = _provider.Requests.Count;
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("target-input")]));

        Assert.Equal(before, _provider.Requests.Count);
        AssertContainsOnce(Transcript(Assert.Single(_neutral.Requests)), "target-input");
    }

    [Fact]
    public async Task ResponsesSwitch_FailedPreTurnCompactionIncludesPendingInputOnceOnRetry()
    {
        await using var factory = CreateFactory(configure: config =>
            config.Providers["destination"] = config.Providers["openai"].Clone());
        var service = CreateService(factory);
        var threadId = await RunFullWindowAsync(service);
        await SwitchProviderAsync(service, threadId, "destination", "target-model");
        _provider.BeforeNextResponse = RejectQuota;
        _provider.FailCompactionForModel = "target-model";

        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("pending-input")]));
        Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);

        _provider.FailCompactionForModel = null;
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("retry-input")]));

        Assert.Equal(TurnStatus.Completed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
        var request = _provider.Requests[^1];
        AssertContainsOnce(request, "pending-input");
        AssertContainsOnce(request, "retry-input");
        Assert.True(request.IndexOf("pending-input", StringComparison.Ordinal)
            < request.IndexOf("retry-input", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RejectedHandoff_ColdResumeSkipsSourceAndResponsesRebuildsFromNeutralHistory()
    {
        string threadId;
        await using (var factory = CreateHandoffFactory())
        {
            threadId = await RunNeutralTurnAfterRejectedHandoffAsync(CreateService(factory));
        }

        var nativeRequests = _provider.Requests.Count;
        await using var resumedFactory = CreateHandoffFactory();
        var resumed = CreateService(resumedFactory);
        await resumed.GetThreadAsync(threadId);
        await DrainAsync(resumed.SubmitInputAsync(threadId, [new TextContent("neutral-after-restart")]));

        Assert.Equal(nativeRequests, _provider.Requests.Count);
        AssertContainsOnce(Transcript(_neutral.Requests[^1]), "neutral-after-restart");

        await SwitchProviderAsync(resumed, threadId, "openai", "gpt-test");
        await DrainAsync(resumed.SubmitInputAsync(threadId, [new TextContent("back-on-responses")]));

        var returned = Assert.Single(_provider.Requests.Skip(nativeRequests));
        Assert.DoesNotContain("encrypted-test", returned);
        AssertContainsOnce(returned, "after-second");
        AssertContainsOnce(returned, "first-neutral-input");
        AssertContainsOnce(returned, "neutral-after-restart");
        AssertContainsOnce(returned, "back-on-responses");
        Assert.Single(await ReadRecordsAsync(threadId), record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
    }

    [Fact]
    public async Task RejectedHandoff_RollingBackOnlyNeutralTurnRestoresNativeWindow()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunNeutralTurnAfterRejectedHandoffAsync(service);

        await service.RollbackThreadAsync(threadId, 1);
        await SwitchProviderAsync(service, threadId, "openai", "gpt-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-rollback")]));

        var returned = _provider.Requests[^1];
        Assert.Contains("encrypted-test", returned);
        AssertContainsOnce(returned, "after-second");
        AssertContainsOnce(returned, "after-rollback");
        Assert.DoesNotContain("first-neutral-input", returned);
        Assert.DoesNotContain(await ReadRecordsAsync(threadId),
            record => record.ProviderHistoryReplaced?.Reason == "protocol_return");
    }

    [Fact]
    public async Task CancelDuringHandoff_DoesNotSampleTargetOrInstallNeutralCheckpoint()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        await SwitchProviderAsync(service, threadId, "other", NeutralModel);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _provider.BeforeNextResponse = ct =>
        {
            entered.SetResult();
            return Task.Delay(Timeout.Infinite, ct);
        };

        var run = DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("cancel-handoff")]));
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var turn = (await service.GetThreadAsync(threadId)).Turns[^1];
        await service.CancelTurnAsync(threadId, turn.Id);
        await run.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal(TurnStatus.Cancelled, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
        Assert.Empty(_neutral.Requests);
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);

        await SwitchProviderAsync(service, threadId, "openai", "gpt-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-cancellation")]));
        var returned = _provider.Requests[^1];
        Assert.Contains("encrypted-test", returned);
        AssertContainsOnce(returned, "after-cancellation");
    }
}
