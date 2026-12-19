using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed partial class StreamingFunctionInvokingChatClientTests
{
    [Fact]
    public async Task GetStreamingResponseAsync_WhenStreamBreaksAfterText_ReissuesFromGrownHistory()
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("Let me ch")], new IOException("connection reset")),
            ([Text("ecked.")], null));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 1));

        var updates = await CollectAsync(
            client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "status?")]));

        Assert.Equal(2, inner.Requests.Count);
        var reissued = inner.Requests[1];
        Assert.Contains(reissued, message => message.Role == ChatRole.Assistant && message.Text == "Let me ch");
        Assert.Equal("Let me checked.", Text(updates));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenStreamBreaksAfterToolCall_DispatchesToolOnceBeforeReissue()
    {
        var invocations = 0;
        var tool = AIFunctionFactory.Create(() => "sunny", name: "GetWeather");
        var inner = new ScriptedStreamChatClient(
            ([ToolCall("call-1", "GetWeather")], new IOException("connection reset")),
            ([Text("It is sunny.")], null));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 1))
        {
            AdditionalTools = [tool],
            FunctionInvoker = (_, _) =>
            {
                invocations++;
                return ValueTask.FromResult<object?>("sunny");
            }
        };

        var updates = await CollectAsync(
            client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "weather?")]));

        Assert.Equal(1, invocations);
        Assert.Equal(2, inner.Requests.Count);

        var reissued = inner.Requests[1];
        var callIndex = reissued.FindIndex(message =>
            message.Contents.OfType<FunctionCallContent>().Any(call => call.CallId == "call-1"));
        var resultIndex = reissued.FindIndex(message =>
            message.Contents.OfType<FunctionResultContent>().Any(result => result.CallId == "call-1"));
        Assert.True(callIndex >= 0, "The reissued request must carry the truncated tool call.");
        Assert.Equal(callIndex + 1, resultIndex);
        Assert.Equal("It is sunny.", Text(updates));
    }

    [Fact]
    public async Task Reissue_SuccessfulToolResponseStartsTheNextSamplingBudget()
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("starting")], StreamFailure()),
            ([ToolCall("call-1", "GetStatus")], null),
            ([Text("checking")], StreamFailure()),
            ([Text("done")], null));
        var client = new StreamingFunctionInvokingChatClient(new StreamRetryingChatClient(
            inner, new StreamRetryOptions(1, TimeSpan.FromSeconds(10))))
        {
            AdditionalTools = [AIFunctionFactory.Create(() => "ok", name: "GetStatus")]
        };
        var notifications = new List<ModelStreamRetryNotification>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new() { NotifyRetry = notifications.Add });

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "status")]));

        Assert.Equal(4, inner.Requests.Count);
        Assert.Equal([1, 1], notifications.Select(n => n.Attempt));
        Assert.Single(updates.SelectMany(update => update.Contents).OfType<FunctionResultContent>());
        Assert.Equal("startingcheckingdone", Text(updates));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Reissue_PartialToolResponseAndPreOutputReplaySpendTheSameBudget(bool toolFirst)
    {
        var tool = ToolCall("call-1", "GetStatus");
        var inner = new ScriptedStreamChatClient(
            (toolFirst ? [tool] : [], StreamFailure()),
            (toolFirst ? [] : [tool], StreamFailure()),
            ([Text("unexpected")], null));
        var invocations = 0;
        var client = new StreamingFunctionInvokingChatClient(new StreamRetryingChatClient(
            inner, new StreamRetryOptions(1, TimeSpan.FromSeconds(10))))
        {
            AdditionalTools = [AIFunctionFactory.Create(() => ++invocations, name: "GetStatus")]
        };
        var notifications = new List<ModelStreamRetryNotification>();
        var failures = new List<Exception>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new()
        {
            NotifyRetry = notifications.Add,
            NotifyFinalFailure = failures.Add
        });

        var error = await Assert.ThrowsAsync<ProviderFailureException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "status")])));

        Assert.Equal(2, inner.Requests.Count);
        Assert.Equal(toolFirst ? 1 : 0, invocations);
        Assert.Single(notifications);
        Assert.Same(error, Assert.Single(failures));
    }

    [Fact]
    public async Task Reissue_PartialFallbackKeepsToolsSettledAndCanSwitchOnlyOnce()
    {
        var switches = 0;
        var transports = new List<(bool Fallback, bool First)>();
        var inner = new ScriptedStreamChatClient(
            ([Text("starting")], StreamFailure()),
            ([ToolCall("call-1", "GetStatus")], StreamFailure()),
            ([Text("checking")], StreamFailure()),
            ([Text("final")], StreamFailure()),
            ([Text("unexpected")], null))
        {
            OnAttempt = attempt =>
            {
                transports.Add((attempt.UsesFallbackTransport, attempt.IsFirstFallbackAttempt));
                attempt.SwitchToFallbackTransport = () => { switches++; return true; };
            }
        };
        var invocations = 0;
        var client = new StreamingFunctionInvokingChatClient(new StreamRetryingChatClient(
            inner, new StreamRetryOptions(1, TimeSpan.FromSeconds(10))))
        {
            AdditionalTools = [AIFunctionFactory.Create(() => ++invocations, name: "GetStatus")]
        };
        var notifications = new List<ModelStreamRetryNotification>();
        var attempts = new List<ModelStreamAttemptDiagnostic>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new()
        {
            NotifyRetry = notifications.Add,
            NotifyAttemptCompleted = attempts.Add
        });

        await Assert.ThrowsAsync<ProviderFailureException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "status")])));

        Assert.Equal(1, switches);
        Assert.Equal([(false, false), (false, false), (true, true), (true, false)], transports);
        Assert.Equal(["delegated", "transport_fallback", "delegated", "exhausted"], attempts.Select(a => a.RetryDecision));
        Assert.Equal([1, 1], notifications.Select(n => n.Attempt));
        Assert.Equal(1, invocations);
        var history = inner.Requests[3].SelectMany(message => message.Contents).ToList();
        Assert.Single(history.OfType<FunctionCallContent>());
        Assert.Single(history.OfType<FunctionResultContent>());
    }

    private static ProviderFailureException StreamFailure() => new(
        new ProviderFailure(ProviderFailureKind.ResponseStreamDisconnected, ServerRetryAfter: TimeSpan.Zero)
        {
            Message = "connection reset"
        },
        new IOException("wire"));

    [Fact]
    public async Task GetStreamingResponseAsync_WhenToolCallCannotBeDispatched_ClosesThePairItself()
    {
        var inner = new ScriptedStreamChatClient(
            ([ToolCall("call-1", "HostedSearch")], new IOException("connection reset")),
            ([Text("done")], null));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 1))
        {
            TerminateOnUnknownCalls = true
        };

        await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "search")]));

        Assert.Equal(2, inner.Requests.Count);
        var reissued = inner.Requests[1];
        var result = reissued
            .SelectMany(message => message.Contents)
            .OfType<FunctionResultContent>()
            .SingleOrDefault(content => content.CallId == "call-1");
        Assert.NotNull(result);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenReissueBudgetIsExhausted_ThrowsTheFinalFailure()
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("first")], new IOException("first break")),
            ([Text("second")], new IOException("second break")));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 1));

        var failure = await Assert.ThrowsAsync<IOException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Equal("second break", failure.Message);
        Assert.Equal(2, inner.Requests.Count);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WithoutRetryBudget_PreservesTerminalFailure()
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("partial")], new IOException("connection reset")),
            ([Text("unused")], null));
        var client = new StreamingFunctionInvokingChatClient(inner);

        await Assert.ThrowsAsync<IOException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Single(inner.Requests);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenCallerCancels_DoesNotReissue()
    {
        using var cancellation = new CancellationTokenSource();
        var inner = new ScriptedStreamChatClient(
            ([Text("partial")], new OperationCanceledException()),
            ([Text("unused")], null));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 3));
        await cancellation.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            CollectAsync(client.GetStreamingResponseAsync(
                [new ChatMessage(ChatRole.User, "hi")],
                cancellationToken: cancellation.Token)));

        Assert.Empty(inner.Requests);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_ReadsTheBudgetThroughTheTransportRetryClient()
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("Let me ch")], new IOException("connection reset")),
            ([Text("ecked.")], null));
        IChatClient transport = new StreamRetryingChatClient(
            inner,
            new StreamRetryOptions(1, TimeSpan.FromSeconds(30)));
        var client = new StreamingFunctionInvokingChatClient(new PassthroughChatClient(transport));

        var updates = await CollectAsync(
            client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "status?")]));

        Assert.Equal(2, inner.Requests.Count);
        Assert.Equal("Let me checked.", Text(updates));
    }

    [Theory]
    [InlineData("something local went wrong")]
    [InlineData("prompt is too long: 250000 tokens > 200000 maximum")]
    public async Task GetStreamingResponseAsync_WhenFailureIsNotRetryable_DoesNotReissue(string message)
    {
        var inner = new ScriptedStreamChatClient(
            ([Text("partial")], new InvalidOperationException(message)),
            ([Text("unused")], null));
        var client = new StreamingFunctionInvokingChatClient(new RetryBudgetChatClient(inner, 3));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Single(inner.Requests);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenTransportExhaustsItsBudget_DoesNotStartAnotherRound()
    {
        var inner = new ScriptedStreamChatClient(([], new ProviderFailureException(
            new ProviderFailure(ProviderFailureKind.ResponseStreamDisconnected, ServerRetryAfter: TimeSpan.Zero),
            new IOException("connection reset"))));
        IChatClient transport = new StreamRetryingChatClient(
            inner,
            new StreamRetryOptions(2, TimeSpan.FromSeconds(30)));
        var client = new StreamingFunctionInvokingChatClient(new PassthroughChatClient(transport));

        var failure = await Assert.ThrowsAsync<ProviderFailureException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Equal(ProviderFailureKind.ResponseTooManyFailedAttempts, failure.Failure.Kind);
        Assert.Equal(3, inner.Requests.Count);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenErrorOnlyResponseIsOverload_ReportsTheClassification()
    {
        ProviderFailure? classified = null;
        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyFailureClassified = failure => classified = failure
        });
        var inner = new ScriptedStreamChatClient(
            ([ToolCall("call-1", "GetStatus")], null),
            ([ErrorUpdate("server_is_overloaded Our servers are currently overloaded.")], null));
        var client = new StreamingFunctionInvokingChatClient(
            new RetryBudgetChatClient(inner, 3, new OpenAIProviderFailureClassifier(isSubscriptionBackend: true)))
        {
            AdditionalTools = [AIFunctionFactory.Create(() => "ok", name: "GetStatus")]
        };

        await Assert.ThrowsAsync<EmptyProviderResponseException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Equal(ProviderFailureKind.ServerOverloaded, classified?.Kind);
        Assert.Equal(2, inner.Requests.Count);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WhenErrorOnlyResponseIsRetryable_ReissuesTheRequest()
    {
        var inner = new ScriptedStreamChatClient(
            ([ErrorUpdate("slow_down: please try again in 0ms")], null),
            ([Text("done")], null));
        var client = new StreamingFunctionInvokingChatClient(
            new RetryBudgetChatClient(inner, 1, new OpenAIProviderFailureClassifier(isSubscriptionBackend: true)));

        var updates = await CollectAsync(
            client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(2, inner.Requests.Count);
        Assert.Equal("done", Text(updates));
    }

    private static ChatResponseUpdate Text(string text) => new(ChatRole.Assistant, text);

    private static string Text(IEnumerable<ChatResponseUpdate> updates) =>
        string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>()
            .Select(content => content.Text));

    private static ChatResponseUpdate ToolCall(string callId, string name) =>
        new(ChatRole.Assistant, [new FunctionCallContent(callId, name, new Dictionary<string, object?>())]);

    private static ChatResponseUpdate ErrorUpdate(string message) =>
        new(ChatRole.Assistant, [new ErrorContent(message)]);

    private sealed class PassthroughChatClient(IChatClient innerClient) : DelegatingChatClient(innerClient);

    private sealed class RetryBudgetChatClient(
        IChatClient innerClient,
        int maxStreamRetries,
        IProviderFailureClassifier? classifier = null)
        : DelegatingChatClient(innerClient), IStreamRetryBudget
    {
        public int MaxStreamRetries => maxStreamRetries;

        public override object? GetService(Type serviceType, object? serviceKey = null) =>
            serviceType == typeof(IProviderFailureClassifier) && classifier is not null
                ? classifier
                : base.GetService(serviceType, serviceKey);
    }

    private sealed class ScriptedStreamChatClient(
        params (ChatResponseUpdate[] Updates, Exception? Failure)[] script) : IChatClient
    {
        public List<List<ChatMessage>> Requests { get; } = [];
        public Action<ModelStreamAttemptRuntimeContext>? OnAttempt { get; init; }

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            OnAttempt?.Invoke(ModelStreamAttemptRuntimeScope.Current!);
            var index = Requests.Count;
            Requests.Add([.. chatMessages]);
            var step = index < script.Length ? script[index] : script[^1];
            return StreamAsync(step.Updates, step.Failure);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }

        private static async IAsyncEnumerable<ChatResponseUpdate> StreamAsync(
            ChatResponseUpdate[] updates,
            Exception? failure)
        {
            foreach (var update in updates)
            {
                await Task.Yield();
                yield return update;
            }

            if (failure != null)
                throw failure;
        }
    }
}
