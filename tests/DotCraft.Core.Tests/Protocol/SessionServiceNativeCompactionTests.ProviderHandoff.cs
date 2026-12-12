using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    private readonly NeutralProvider _neutral = new();

    [Fact]
    public async Task ProviderChangeAfterNativeCompaction_SendsTheHandoffSummaryInsteadOfTheTranscript()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ResponseText = "handoff-summary";
        var nativeRequests = _provider.Requests.Count;

        await SwitchProviderAsync(service, threadId, "other", "claude-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("on-other")]));

        var summaryRequest = Assert.Single(_provider.Requests.Skip(nativeRequests));
        Assert.Contains("encrypted-test", summaryRequest);
        Assert.DoesNotContain("on-other", summaryRequest);
        var sent = Transcript(_neutral.Requests[0]);
        Assert.Contains("handoff-summary", sent);
        AssertContainsOnce(sent, "on-other");
        Assert.DoesNotContain("first-turn", sent);
        Assert.DoesNotContain("second-turn", sent);
        Assert.DoesNotContain("after-second", sent);
        Assert.Contains(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);

        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("second-on-other")]));
        Assert.Equal(nativeRequests + 1, _provider.Requests.Count);
    }

    [Fact]
    public async Task HandoffSummaryRejectedBelowBlockingLimit_FailsHandoffAndContinuesOnNeutralHistory()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.OverflowNextRequest = true;

        await SwitchProviderAsync(service, threadId, "other", "claude-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("on-other")]));

        var sent = Transcript(_neutral.Requests[0]);
        AssertContainsOnce(sent, "on-other");
        Assert.Contains("first-turn", sent);
        Assert.DoesNotContain(await ReadRecordsAsync(threadId), record => record.ContextCompacted != null);
        Assert.Equal(TurnStatus.Completed, (await service.GetThreadAsync(threadId)).Turns[^1].Status);
    }

    [Fact]
    public async Task ReturnToResponsesAfterHandoff_RebuildsFromTheHandoffCheckpoint()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ResponseText = "handoff-summary";
        await SwitchProviderAsync(service, threadId, "other", "claude-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("on-other")]));
        _provider.ResponseText = "ok";

        await SwitchProviderAsync(service, threadId, "openai", "gpt-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("back-on-responses")]));

        var returned = _provider.Requests[^1];
        Assert.Contains("handoff-summary", returned);
        Assert.Contains("on-other", returned);
        Assert.DoesNotContain("encrypted-test", returned);
        Assert.DoesNotContain("first-turn", returned);
        Assert.Equal("protocol_return", (await ReadRecordsAsync(threadId))
            .Last(record => record.ProviderHistoryReplaced != null).ProviderHistoryReplaced!.Reason);
    }

    [Fact]
    public async Task ProviderChangeWithoutNativeCompaction_SendsTheNeutralHistoryWithoutHandoff()
    {
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first-turn")]));
        var nativeRequests = _provider.Requests.Count;

        await SwitchProviderAsync(service, thread.Id, "other", "claude-test");
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("on-other")]));

        Assert.Equal(nativeRequests, _provider.Requests.Count);
        Assert.Contains("first-turn", Transcript(_neutral.Requests[0]));
        Assert.DoesNotContain(await ReadRecordsAsync(thread.Id), record => record.ContextCompacted != null);
    }

    [Fact]
    public async Task PreviousProviderRemovedAboveBlockingLimit_FailsTheTurnWithCompactionError()
    {
        string threadId;
        await using (var factory = CreateHandoffFactory())
        {
            var service = CreateService(factory);
            threadId = await RunCompactedThreadAsync(service);
            _provider.ReportHighUsageNextResponse = true;
            await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("fill-window")]));
            _provider.ReportHighUsageNextResponse = false;
        }

        await using var resumedFactory = CreateFactory(
            configure: config =>
            {
                config.Providers.Remove("openai");
                config.Providers["other"] = new AppConfig.ModelProviderConfig
                {
                    Protocol = ModelProviderProtocols.AnthropicMessages, ApiKey = "sk-ant-test", EndPoint = "https://127.0.0.1:9"
                };
                config.ProviderId = "other";
                config.ProviderPreferences["other"] = new ModelPreference { Model = "claude-test" };
            },
            otherProvider: _neutral);
        var resumed = CreateService(resumedFactory);
        await SwitchProviderAsync(resumed, threadId, "other", "claude-test");
        await DrainAsync(resumed.SubmitInputAsync(threadId, [new TextContent("after-removal")]));

        Assert.Empty(_neutral.Requests);
        var failedTurn = (await resumed.GetThreadAsync(threadId)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);
    }

    [Fact]
    public async Task HandoffCheckpointCommitFailureAboveBlockingLimit_FailsTheTurnWithCompactionError()
    {
        var writer = new FailingCheckpointWriter();
        await using var factory = CreateHandoffFactory();
        var service = CreateService(factory, writer);
        var threadId = await RunCompactedThreadAsync(service);
        _provider.ReportHighUsageNextResponse = true;
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("fill-window")]));
        _provider.ReportHighUsageNextResponse = false;

        writer.FailCheckpoints = true;
        await SwitchProviderAsync(service, threadId, "other", "claude-test");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("blocked-handoff")]));

        Assert.Empty(_neutral.Requests);
        var failedTurn = (await service.GetThreadAsync(threadId)).Turns[^1];
        Assert.Equal(TurnStatus.Failed, failedTurn.Status);
        var error = Assert.IsType<ErrorPayload>(Assert.Single(failedTurn.Items, item => item.Type == ItemType.Error).Payload);
        Assert.Equal("agent_context_compaction_failed", error.Code);
    }

    private AgentFactory CreateHandoffFactory() => CreateFactory(
        configure: config => config.Providers["other"] = new AppConfig.ModelProviderConfig
        {
            Protocol = ModelProviderProtocols.AnthropicMessages, ApiKey = "sk-ant-test", EndPoint = "https://127.0.0.1:9"
        },
        otherProvider: _neutral);

    private async Task<string> RunCompactedThreadAsync(SessionService service)
    {
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("first-turn")]));
        await CompactAsync(service, thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("second-turn")]));
        await CompactAsync(service, thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-second")]));
        return thread.Id;
    }

    private static async Task SwitchProviderAsync(SessionService service, string threadId, string providerId, string model)
    {
        var thread = await service.GetThreadAsync(threadId);
        var configuration = ThreadConfigurationCloner.Clone(thread.Configuration ?? new ThreadConfiguration());
        configuration.ProviderId = providerId;
        configuration.Model = model;
        await service.UpdateThreadConfigurationAsync(threadId, configuration);
    }

    private static string Transcript(IReadOnlyList<ChatMessage> messages) =>
        string.Join("\n", messages.Select(message => message.Text));

    private sealed class NeutralProvider : IModelProvider
    {
        public List<IReadOnlyList<ChatMessage>> Requests { get; } = [];
        public List<string> RequestModels { get; } = [];
        public long? InputTokensNextResponse { get; set; }
        public IReadOnlyCollection<string> Protocols => [ModelProviderProtocols.AnthropicMessages];
        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => new Client(this, runtime.Model);

        private sealed class Client(NeutralProvider owner, string model) : IChatClient
        {
            public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
                CancellationToken cancellationToken = default)
            {
                owner.Requests.Add(messages.ToList());
                owner.RequestModels.Add(model);
                return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "ok")));
            }

            public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
                ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
            {
                owner.Requests.Add(messages.ToList());
                owner.RequestModels.Add(model);
                await Task.CompletedTask;
                yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
                if (owner.InputTokensNextResponse is { } inputTokens)
                {
                    owner.InputTokensNextResponse = null;
                    yield return new ChatResponseUpdate
                    {
                        Role = ChatRole.Assistant,
                        Contents = [new UsageContent(new UsageDetails { InputTokenCount = inputTokens, OutputTokenCount = 10 })]
                    };
                }
            }

            public object? GetService(Type serviceType, object? serviceKey = null) => null;
            public void Dispose() { }
        }
    }

    private sealed class FailingCheckpointWriter : IRolloutWriter
    {
        private readonly OrderedRolloutWriter _inner = new();
        public bool FailCheckpoints { get; set; }

        public Task AddBatchAsync(string threadId, string path, IReadOnlyList<ThreadRolloutRecord> records,
            CancellationToken ct = default)
        {
            if (FailCheckpoints && records.Any(record => record.ContextCompacted is not null))
                throw new RolloutPersistenceException("checkpoint write failed", new IOException("disk full"));
            return _inner.AddBatchAsync(threadId, path, records, ct);
        }

        public Task<RolloutWriteReceipt> FlushAsync(string threadId, CancellationToken ct = default) => _inner.FlushAsync(threadId, ct);
        public Task CloseAsync(string threadId, CancellationToken ct = default, bool discardPending = false) =>
            _inner.CloseAsync(threadId, ct, discardPending);
        public Task ShutdownAllAsync(CancellationToken ct = default) => _inner.ShutdownAllAsync(ct);
    }
}
