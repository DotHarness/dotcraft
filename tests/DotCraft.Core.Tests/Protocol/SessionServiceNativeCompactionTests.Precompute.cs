using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    [Fact]
    public async Task PrecomputeWithinOneTurnRetainsToolCallAndResultOnTheNextRequest()
    {
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 126_999;
        _provider.ToolNextResponse = true;
        await using var factory = CreateFactory();
        var agent = factory.CreateAgentWithTools(
            [AIFunctionFactory.Create(() =>
            {
                _provider.InputTokensNextResponse = 150_000;
                return "status-after-cut";
            }, name: "GetStatus")], null, factory.RuntimeContext, "Use the status tool.");
        var service = new SessionService(factory, agent,
            new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft"))), new SessionGate());
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("check status")]));
        Assert.Equal(2, _provider.Requests.Count);
        Assert.DoesNotContain("status-after-cut", JsonSerializer.Serialize(Assert.Single(_provider.Compactions).Input));
        var request = _provider.Requests.Last();
        AssertContainsOnce(request, "encrypted-test");
        AssertContainsOnce(request, "status-after-cut");
        using var wire = JsonDocument.Parse(request);
        var items = wire.RootElement.GetProperty("input").EnumerateArray();
        var call = Assert.Single(items, i => i.GetProperty("type").GetString() == "function_call");
        var result = Assert.Single(items, i => i.GetProperty("type").GetString() == "function_call_output");
        Assert.Equal(call.GetProperty("call_id").GetString(), result.GetProperty("call_id").GetString());
        await service.DisposeAsync();
    }

    [Fact]
    public async Task FailedPrecomputeDoesNotTripTheBreakerOrCommitHistory()
    {
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 126_999;
        _provider.BeforeNextCompact = _ => throw new InvalidDataException("invalid compaction response");
        await using var factory = CreateFactory(configure: config => config.Compaction.MaxConsecutiveFailures = 1);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await foreach (var evt in service.SubmitInputAsync(thread.Id, [new TextContent("first")]))
            Assert.NotEqual("compactFailed", evt.SystemEventPayload?.Kind);
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
        Assert.NotNull(pending);
        Assert.Null(await pending);
        Assert.DoesNotContain(await ReadRecordsAsync(thread.Id), record => record.ProviderHistoryReplaced != null);
        _provider.InputTokensNextResponse = 150_000;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("second")]));
        Assert.Equal(2, _provider.Compactions.Count);
        Assert.Single(await ReadRecordsAsync(thread.Id), record => record.ProviderHistoryReplaced != null);
        AssertContainsOnce(_provider.Requests.Last(), "encrypted-test");
        await service.DisposeAsync();
    }

    [Fact]
    public async Task InterruptingOverflowRecoveryStopsWaitingButLeavesPreparationRunning()
    {
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 119_000;
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _provider.BeforeNextCompact = ct => release.Task.WaitAsync(ct);
        await using var factory = CreateFactory();
        await using var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first")]));
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
        Assert.NotNull(pending);

        _provider.OverflowNextRequest = true;
        var turn = await service.StartOrSteerTurnAsync(thread.Id, [new TextContent("overflow")]);
        var events = new List<string>();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await foreach (var evt in turn.Events!.WithCancellation(timeout.Token))
        {
            if (evt.SystemEventPayload?.Kind is not { } kind)
                continue;
            events.Add(kind);
            if (kind == "compacting")
                await service.CancelTurnAsync(thread.Id, turn.Turn.Id);
        }

        Assert.Equal(["compacting", "compactCancelled"], events);
        Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(thread.Id)).Turns[^1].Status);
        Assert.DoesNotContain(await ReadRecordsAsync(thread.Id), record => record.ProviderHistoryReplaced != null);
        release.SetResult();
        Assert.NotNull(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Single(_provider.Compactions);
    }

    [Fact]
    public async Task ModeOnlyTurnStartDiscardsThePreviousPreparationBeforeCompaction()
    {
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 126_999;
        await using var factory = CreateFactory();
        await using var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("agent request")]));
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
        Assert.NotNull(pending);
        Assert.NotNull(await pending.WaitAsync(TimeSpan.FromSeconds(5)));

        var turn = await service.StartOrSteerTurnAsync(thread.Id, [new TextContent("plan request")],
            settings: new() { Mode = "plan" });
        await DrainAsync(turn.Events!);
        Assert.Equal(2, _provider.Compactions.Count);
        Assert.Single(await ReadRecordsAsync(thread.Id), record => record.ProviderHistoryReplaced != null);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task PrecomputeRetainsNativeSuffixAtOverflowOrTurnEnd(bool overflow)
    {
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 119_000;
        _provider.ResponseText = "retained response";
        await using var factory = CreateFactory(postTurnCompactThresholdPercent: overflow ? 0 : 85);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start request")]));
        if (overflow)
        {
            var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
            Assert.NotNull(pending);
            Assert.NotNull(await pending.WaitAsync(TimeSpan.FromSeconds(10)));
            _provider.OverflowNextRequest = true;
            var events = new List<string>();
            await foreach (var evt in service.SubmitInputAsync(thread.Id, [new TextContent("overflow request")]))
            {
                if (evt.SystemEventPayload?.Kind is "compacting" or "compacted")
                    events.Add(evt.SystemEventPayload.Kind);
            }
            Assert.Equal(["compacted"], events);
            Assert.Equal(TurnStatus.Failed, (await service.GetThreadAsync(thread.Id)).Turns[^1].Status);
        }
        var records = await ReadRecordsAsync(thread.Id);
        var replacement = Assert.Single(records, record => record.ProviderHistoryReplaced != null);
        var entries = JsonSerializer.Serialize(replacement.ProviderHistoryReplaced!.Entries);
        AssertContainsOnce(entries, "retained response");
        if (overflow)
            AssertContainsOnce(entries, "overflow request");
        Assert.Single(_provider.Compactions);
        await service.DisposeAsync();
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task PrecomputeReusesNativeWindowAndPreservesLaterOutputOnce(bool lite, bool cold)
    {
        _provider.AdvertisedUseResponsesLite = lite;
        _provider.AdvertisedContextBudget = new ProviderContextBudget(160_000);
        _provider.InputTokensNextResponse = 126_999;
        _provider.ResponseText = "output after the prepared boundary";
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("original question")]));
        var pending = service.DebugGetRuntime(thread.Id)!.Precomputer!.Pending;
        Assert.NotNull(pending);
        Assert.NotNull(await pending.WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.Single(_provider.Compactions);
        Assert.DoesNotContain("output after the prepared boundary", JsonSerializer.Serialize(_provider.Compactions));
        Assert.DoesNotContain(await ReadRecordsAsync(thread.Id), r => r.ProviderHistoryReplaced != null);
        if (cold)
        {
            await service.DisposeAsync();
            service = CreateService(factory);
            await service.ResumeThreadAsync(thread.Id);
        }

        _provider.InputTokensNextResponse = 150_000;
        _provider.ResponseText = "final response";
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("follow-up question")]));
        var installed = Assert.Single(await ReadRecordsAsync(thread.Id), r => r.ProviderHistoryReplaced != null);
        var entries = JsonSerializer.Serialize(installed.ProviderHistoryReplaced!.Entries);
        AssertContainsOnce(entries, "encrypted-test");
        AssertContainsOnce(entries, "output after the prepared boundary");
        Assert.True(entries.IndexOf("encrypted-test", StringComparison.Ordinal)
            < entries.IndexOf("output after the prepared boundary", StringComparison.Ordinal));
        Assert.Single(_provider.Compactions);
        var request = _provider.Requests.Last();
        AssertContainsOnce(request, "output after the prepared boundary");
        AssertContainsOnce(request, "follow-up question");
        AssertContainsOnce(request, "encrypted-test");
        await service.DisposeAsync();
    }
}
