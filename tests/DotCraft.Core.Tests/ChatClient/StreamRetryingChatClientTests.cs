using System.Net;
using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed partial class StreamRetryingChatClientTests
{
    private const int FastIdleTimeoutMs = 250;
    private static readonly TimeSpan HangingStreamCompletionTimeout = TimeSpan.FromSeconds(10);

    [Fact]
    public async Task GetStreamingResponseAsync_RetriesBeforeVisibleUpdateAndReportsAttempts()
    {
        var inner = new SequenceChatClient(
            _ => ThrowStream(new IOException("stream closed before completion")),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var notifications = new List<string>();
        var attempts = new List<ModelStreamAttemptDiagnostic>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = n => notifications.Add($"{n.Attempt}/{n.MaxAttempts}"),
            NotifyAttemptCompleted = attempts.Add
        });

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(2, inner.Calls);
        Assert.Equal(["1/1"], notifications);
        Assert.Equal("ok", string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
        Assert.Equal([1, 2], attempts.Select(static attempt => attempt.AttemptNumber).ToArray());
        Assert.Equal("scheduled", attempts[0].RetryDecision);
        Assert.Equal("io", attempts[0].FailureKind);
        Assert.Equal("succeeded", attempts[1].Outcome);
        Assert.Equal("none", attempts[1].RetryDecision);
        Assert.Null(attempts[1].FailureKind);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_RetriesWhenIdleMoveNextAndDisposeHangBeforeVisibleUpdate()
    {
        var inner = new SequenceChatClient(
            _ => new HangingStream(),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1, idleTimeoutMs: FastIdleTimeoutMs));
        var notifications = new List<string>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = n => notifications.Add($"{n.Attempt}/{n.MaxAttempts}")
        });

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
            .WaitAsync(HangingStreamCompletionTimeout);

        Assert.Equal(2, inner.Calls);
        Assert.Equal(["1/1"], notifications);
        Assert.Equal("ok", string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_RetriesPrematureResponseEndedBeforeVisibleUpdate()
    {
        var inner = new SequenceChatClient(
            _ => ThrowStream(new ResponseEnded("The response ended prematurely.")),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var notifications = new List<string>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = n => notifications.Add($"{n.Attempt}/{n.MaxAttempts}:{n.Failure.GetType().Name}")
        });

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(2, inner.Calls);
        Assert.Equal(["1/1:ResponseEnded"], notifications);
        Assert.Equal("ok", string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_DelegatesRetryAfterVisibleUpdate()
    {
        var inner = new SequenceChatClient(
            _ => StreamThenThrow(
                [new ChatResponseUpdate(ChatRole.Assistant, "partial")],
                new IOException("connection reset")),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "retry")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var seen = new List<ChatResponseUpdate>();
        var suppressed = new List<string>();
        var attempts = new List<ModelStreamAttemptDiagnostic>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyRetrySuppressed = (exception, reason) => suppressed.Add($"{exception.GetType().Name}:{reason}"),
            NotifyAttemptCompleted = attempts.Add
        });

        await Assert.ThrowsAsync<IOException>(async () =>
        {
            await foreach (var update in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
                seen.Add(update);
        });

        Assert.Equal(1, inner.Calls);
        Assert.Equal("partial", string.Concat(seen.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
        Assert.Equal(["IOException:delegated_to_turn_loop"], suppressed);
        var attempt = Assert.Single(attempts);
        Assert.Equal("failed", attempt.Outcome);
        Assert.Equal("delegated", attempt.RetryDecision);
        Assert.True(attempt.VisibleOutputEmitted);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_DoesNotRetryAfterVisibleUpdateWhenStreamGoesIdle()
    {
        var inner = new SequenceChatClient(
            _ => new HangingStream([new ChatResponseUpdate(ChatRole.Assistant, "partial")], disposeHangs: false),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "retry")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1, idleTimeoutMs: FastIdleTimeoutMs));
        var seen = new List<ChatResponseUpdate>();

        var exception = await Record.ExceptionAsync(async () =>
        {
            await ConsumeAsync().WaitAsync(HangingStreamCompletionTimeout);
        });

        Assert.IsAssignableFrom<IOException>(exception);
        Assert.Contains("Provider stream idle", exception.Message);
        Assert.Equal(1, inner.Calls);
        Assert.Equal("partial", string.Concat(seen.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));

        async Task ConsumeAsync()
        {
            await foreach (var update in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
                seen.Add(update);
        }
    }

    [Fact]
    public async Task GetStreamingResponseAsync_RetriesAfterUsageOnlyUpdateWithoutLeakingUsage()
    {
        var failedUsage = new UsageContent(new UsageDetails { InputTokenCount = 10, OutputTokenCount = 1 });
        var inner = new SequenceChatClient(
            _ => StreamThenThrow(
                [new ChatResponseUpdate(ChatRole.Assistant, [failedUsage])],
                new ProviderFailureException(
                    new ProviderFailure(ProviderFailureKind.ServerOverloaded, ServerRetryAfter: TimeSpan.Zero),
                    new IOException("overloaded"))),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));

        var seen = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(2, inner.Calls);
        Assert.Equal("ok", Assert.Single(seen).Text);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_FallsBackAfterBufferedErrorAndEchoWithoutPublishingEither()
    {
        var failure = new ProviderFailure(ProviderFailureKind.ServerOverloaded, 503, ServerRetryAfter: TimeSpan.Zero)
        {
            Message = "temporarily overloaded"
        };
        var exception = new ProviderFailureException(failure, new IOException("wire"));
        var inner = new SequenceChatClient(
            _ =>
            {
                ModelStreamAttemptRuntimeScope.Current!.SwitchToFallbackTransport = () => true;
                return StreamThenThrow([new ChatResponseUpdate(ChatRole.Tool, [
                    new FunctionResultContent("call-1", "tool result"),
                    new ErrorContent("server_error") { ErrorCode = "server_error" }
                ])], exception);
            },
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 0));
        var history = new AttemptRecorder();
        var identity = new ProviderConversationIdentity(
            "thread", "thread", null, null, "turn", "window", ProviderRequestKind.Turn, 0, "user", null);
        using var request = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, History: history));
        var notifications = new List<ModelStreamRetryNotification>();
        var attempts = new List<ModelStreamAttemptDiagnostic>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new()
        {
            NotifyRetry = notifications.Add,
            NotifyAttemptCompleted = attempts.Add
        });

        var seen = await CollectAsync(client.GetStreamingResponseAsync([
            new ChatMessage(ChatRole.Tool, [new FunctionResultContent("call-1", "tool result")])
        ]));

        Assert.Equal(2, inner.Calls);
        Assert.Equal("ok", Assert.Single(seen).Text);
        Assert.Equal(["abort:attempt-1", "end:attempt-1"], history.Events);
        Assert.Empty(notifications);
        Assert.Equal("transport_fallback", attempts[0].RetryDecision);
        Assert.Equal("serverOverloaded", attempts[0].FailureKind);
        Assert.Equal(503, attempts[0].StatusCode);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_OfferedFallbackHandlesRetryableHttpThrottle()
    {
        var inner = new SequenceChatClient(
            _ =>
            {
                ModelStreamAttemptRuntimeScope.Current!.SwitchToFallbackTransport = () => true;
                return ThrowStream(new HttpRequestException("throttled", null, HttpStatusCode.TooManyRequests));
            },
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 0));
        var notifications = new List<ModelStreamRetryNotification>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new() { NotifyRetry = notifications.Add });

        var seen = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal("ok", Assert.Single(seen).Text);
        Assert.Empty(notifications);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_RejectsTerminalFailureEvenWhenFallbackIsOffered()
    {
        var failure = new ProviderFailureException(
            new ProviderFailure(ProviderFailureKind.ServerOverloaded, 503),
            new IOException("overloaded"));
        var inner = new SequenceChatClient(_ =>
        {
            ModelStreamAttemptRuntimeScope.Current!.SwitchToFallbackTransport = () => true;
            return ThrowStream(failure);
        });
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 0));

        var thrown = await Assert.ThrowsAsync<ProviderFailureException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Same(failure, thrown);
        Assert.Equal(1, inner.Calls);
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests)]
    [InlineData(HttpStatusCode.BadRequest)]
    public async Task GetStreamingResponseAsync_DoesNotReplayNonTransientHttpFailure(HttpStatusCode status)
    {
        var inner = new SequenceChatClient(
            _ => ThrowStream(new HttpRequestException("failed", null, status)),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "retry")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 3));

        await Assert.ThrowsAsync<HttpRequestException>(() =>
            CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Equal(1, inner.Calls);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_RetriesCompletedServerErrorOnceWithoutVisibleOutput()
    {
        var inner = new SequenceChatClient(
            _ => Stream([
                new ChatResponseUpdate(ChatRole.Tool, [
                    new FunctionResultContent("call-1", "tool result"),
                    new ErrorContent("request failed; request ID req_first")
                    {
                        ErrorCode = "server_error"
                    }
                ])
            ]),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(
            inner,
            new StreamRetryOptions(
                MaxRetries: 0,
                IdleTimeout: TimeSpan.FromSeconds(30),
                ProviderServerErrorMaxRetries: 1));
        var attempts = new List<ModelStreamAttemptDiagnostic>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyAttemptCompleted = attempts.Add
        });

        var updates = await CollectAsync(client.GetStreamingResponseAsync([
            new ChatMessage(ChatRole.Tool, [new FunctionResultContent("call-1", "tool result")])
        ]));

        Assert.Equal(2, inner.Calls);
        Assert.DoesNotContain(
            updates.SelectMany(update => update.Contents),
            content => content is FunctionResultContent or ErrorContent);
        Assert.Equal("ok", Assert.Single(updates.SelectMany(update => update.Contents).OfType<TextContent>()).Text);
        Assert.Equal([1, 2], attempts.Select(static attempt => attempt.AttemptNumber).ToArray());
        Assert.Equal("provider_server_error", attempts[0].FailureKind);
        Assert.Equal(1, attempts[0].RetryLimit);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_SurfacesFinalServerErrorRequestIdAfterSingleRetry()
    {
        var inner = new SequenceChatClient(
            _ => Stream([
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new ErrorContent("request failed; request ID req_first") { ErrorCode = "server_error" }
                ])
            ]),
            _ => Stream([
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new ErrorContent("request failed; request ID req_final") { ErrorCode = "server_error" }
                ])
            ]));
        var client = new StreamRetryingChatClient(
            inner,
            new StreamRetryOptions(
                MaxRetries: 0,
                IdleTimeout: TimeSpan.FromSeconds(30),
                ProviderServerErrorMaxRetries: 1));

        var exception = await Assert.ThrowsAsync<ProviderFailureException>(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
            {
            }
        });

        Assert.Equal(2, inner.Calls);
        Assert.Contains("req_final", exception.Message, StringComparison.Ordinal);
        Assert.Equal(ProviderFailureKind.ResponseTooManyFailedAttempts, exception.Failure.Kind);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_DoesNotRetryCompletedServerErrorAfterVisibleOutput()
    {
        var inner = new SequenceChatClient(
            _ => Stream([
                new ChatResponseUpdate(ChatRole.Assistant, "partial"),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new ErrorContent("request failed; request ID req_visible") { ErrorCode = "server_error" }
                ])
            ]),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "retry")]));
        var client = new StreamRetryingChatClient(
            inner,
            new StreamRetryOptions(
                MaxRetries: 0,
                IdleTimeout: TimeSpan.FromSeconds(30),
                ProviderServerErrorMaxRetries: 1));

        var updates = await CollectAsync(
            client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(1, inner.Calls);
        Assert.Equal("partial", Assert.Single(updates.SelectMany(update => update.Contents).OfType<TextContent>()).Text);
        Assert.Contains(
            updates.SelectMany(update => update.Contents).OfType<ErrorContent>(),
            error => error.Message.Contains("req_visible", StringComparison.Ordinal));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_PreservesNonVisibleUpdateOrderBeforeFirstVisibleUpdate()
    {
        var metadata = new ChatResponseUpdate { Role = ChatRole.Assistant };
        var functionCall = new FunctionCallContent("call-1", "ReadFile", new Dictionary<string, object?>());
        var toolUse = new ChatResponseUpdate(ChatRole.Assistant, [functionCall]);
        var usage = new ChatResponseUpdate(ChatRole.Assistant, [
            new UsageContent(new UsageDetails { InputTokenCount = 10, OutputTokenCount = 1 })
        ]);
        var inner = new SequenceChatClient(_ => Stream([metadata, toolUse, usage]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(3, updates.Count);
        Assert.Same(metadata, updates[0]);
        Assert.Same(toolUse, updates[1]);
        Assert.Same(usage, updates[2]);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_DoesNotRetryUserCancellation()
    {
        using var cts = new CancellationTokenSource();
        var inner = new SequenceChatClient(_ => ThrowStream(new OperationCanceledException(cts.Token)));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        cts.Cancel();

        var exception = await Record.ExceptionAsync(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync(
                               [new ChatMessage(ChatRole.User, "hi")],
                               cancellationToken: cts.Token))
            {
            }
        });

        Assert.IsAssignableFrom<OperationCanceledException>(exception);
        Assert.Equal(1, inner.Calls);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_WaitsForInFlightMoveNextCancellationCleanup()
    {
        using var cancellation = new CancellationTokenSource();
        var stream = new CancellationCleanupStream();
        var inner = new SequenceChatClient(_ => stream);
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var consuming = CollectAsync(client.GetStreamingResponseAsync(
            [new ChatMessage(ChatRole.User, "hi")],
            cancellationToken: cancellation.Token));

        await stream.MoveNextStarted.Task.WaitAsync(HangingStreamCompletionTimeout);
        await cancellation.CancelAsync();
        await stream.CancellationObserved.Task.WaitAsync(HangingStreamCompletionTimeout);
        Assert.False(consuming.IsCompleted);

        stream.AllowCleanup.TrySetResult();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await consuming.WaitAsync(HangingStreamCompletionTimeout));
        Assert.True(stream.CleanupCompleted.Task.IsCompletedSuccessfully);
        Assert.Equal(1, inner.Calls);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_ThrowsAfterRetryBudgetExhausted()
    {
        var inner = new SequenceChatClient(
            _ => ThrowStream(new IOException("first")),
            _ => ThrowStream(new IOException("second")));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var finalFailures = new List<string>();
        var attempts = new List<ModelStreamAttemptDiagnostic>();

        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyFinalFailure = exception => finalFailures.Add($"{exception.GetType().Name}:{exception.Message}"),
            NotifyAttemptCompleted = attempts.Add
        });

        var exception = await Assert.ThrowsAsync<ProviderFailureException>(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]))
            {
            }
        });

        Assert.Equal("second", exception.Message);
        Assert.Equal(ProviderFailureKind.ResponseTooManyFailedAttempts, exception.Failure.Kind);
        Assert.True(exception.Failure.IsTerminal);
        Assert.Equal(2, inner.Calls);
        Assert.Equal(["ProviderFailureException:second"], finalFailures);
        Assert.Equal(["scheduled", "exhausted"], attempts.Select(static attempt => attempt.RetryDecision).ToArray());
    }

    [Fact]
    public async Task GetStreamingResponseAsync_PreservesStreamFailureWhenEnumeratorDisposeThrows()
    {
        var inner = new SequenceChatClient(
            _ => new DisposeThrowingStream(new IOException("stream closed"), new NotSupportedException("dispose unsupported")),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));

        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(2, inner.Calls);
        Assert.Equal("ok", string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_KeepsRequestAndTransportAcrossVisibleUpdates()
    {
        var inner = new SequenceChatClient(_ =>
        {
            ModelStreamAttemptRuntimeScope.Current!.CaptureTransportResponse(200, "request-a", null, null, null);
            return Stream([new(ChatRole.Assistant, "first"), new(ChatRole.Assistant, "second")]);
        });
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 0));
        var attempts = new List<ModelStreamAttemptDiagnostic>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyAttemptCompleted = attempts.Add
        });

        await using var stream = client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])
            .GetAsyncEnumerator();
        using (PromptCacheRequestShapeTraceScope.UseRequestIndex(3))
            Assert.True(await stream.MoveNextAsync());
        Assert.True(await stream.MoveNextAsync());
        Assert.False(await stream.MoveNextAsync());

        var attempt = Assert.Single(attempts);
        Assert.Equal(3, attempt.RequestIndex);
        Assert.Equal("request-a", attempt.RequestId);
    }

    [Fact]
    public async Task GetStreamingResponseAsync_SwitchesTransportWithFreshBudgetAfterRetriesAreSpent()
    {
        var switches = 0;
        var inner = new SequenceChatClient(
            _ => OfferFallbackThenThrow(() => ++switches == 1),
            _ => OfferFallbackThenThrow(() => ++switches == 1),
            _ => ThrowStream(new IOException("stream closed before completion")),
            _ => Stream([new ChatResponseUpdate(ChatRole.Assistant, "ok")]));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        var attempts = new List<ModelStreamAttemptDiagnostic>();
        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
        {
            NotifyRetry = _ => { },
            NotifyAttemptCompleted = attempts.Add
        });

        using var request = PromptCacheRequestShapeTraceScope.UseRequestIndex(2);
        var updates = await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(1, switches);
        Assert.Equal(4, inner.Calls);
        Assert.All(attempts, attempt => Assert.Equal(2, attempt.RequestIndex));
        Assert.Equal([1, 2, 3, 4], attempts.Select(attempt => attempt.AttemptNumber));
        Assert.Equal(["scheduled", "transport_fallback", "scheduled", "none"], attempts.Select(static attempt => attempt.RetryDecision));
        Assert.Equal("ok", string.Concat(updates.SelectMany(update => update.Contents).OfType<TextContent>().Select(text => text.Text)));
    }

    [Fact]
    public async Task GetStreamingResponseAsync_StaysOnTheFallbackTransportAndSwitchesOnce()
    {
        var switches = 0;
        var usedFallback = new List<bool>();
        IAsyncEnumerable<ChatResponseUpdate> Fail(CancellationToken _)
        {
            usedFallback.Add(ModelStreamAttemptRuntimeScope.Current!.UsesFallbackTransport);
            return OfferFallbackThenThrow(() => ++switches > 0);
        }

        var inner = new SequenceChatClient(Fail, Fail, Fail, Fail);
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        using var scope = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext { NotifyRetry = _ => { } });

        await Assert.ThrowsAnyAsync<Exception>(() => CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")])));

        Assert.Equal(1, switches);
        Assert.Equal([false, false, true, true], usedFallback);
    }

    private static async IAsyncEnumerable<ChatResponseUpdate> OfferFallbackThenThrow(Func<bool> switchTransport)
    {
        await Task.Yield();
        ModelStreamAttemptRuntimeScope.Current!.SwitchToFallbackTransport = switchTransport;
        throw new IOException("stream closed before completion");
#pragma warning disable CS0162
        yield break;
#pragma warning restore CS0162
    }

    private static StreamRetryOptions Options(int maxRetries, int idleTimeoutMs = 30_000) =>
        new(maxRetries, TimeSpan.FromMilliseconds(idleTimeoutMs));

    private static async Task<List<ChatResponseUpdate>> CollectAsync(IAsyncEnumerable<ChatResponseUpdate> updates)
    {
        var collected = new List<ChatResponseUpdate>();
        await foreach (var update in updates)
            collected.Add(update);
        return collected;
    }

    private static async IAsyncEnumerable<ChatResponseUpdate> Stream(IReadOnlyList<ChatResponseUpdate> updates)
    {
        foreach (var update in updates)
        {
            await Task.Yield();
            yield return update;
        }
    }

    private static async IAsyncEnumerable<ChatResponseUpdate> StreamThenThrow(
        IReadOnlyList<ChatResponseUpdate> updates,
        Exception exception)
    {
        foreach (var update in updates)
        {
            await Task.Yield();
            yield return update;
        }

        throw exception;
    }

    private static async IAsyncEnumerable<ChatResponseUpdate> ThrowStream(Exception exception)
    {
        await Task.Yield();
        throw exception;
#pragma warning disable CS0162
        yield break;
#pragma warning restore CS0162
    }

    private sealed class SequenceChatClient(params Func<CancellationToken, IAsyncEnumerable<ChatResponseUpdate>>[] streams)
        : IChatClient
    {
        private int _calls;

        public int Calls => _calls;

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            var callIndex = Interlocked.Increment(ref _calls) - 1;
            var stream = streams[Math.Min(callIndex, streams.Length - 1)];
            return stream(cancellationToken);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }

    private sealed class ResponseEnded(string message) : Exception(message);

    private sealed class DisposeThrowingStream(Exception moveNextException, Exception disposeException)
        : IAsyncEnumerable<ChatResponseUpdate>, IAsyncEnumerator<ChatResponseUpdate>
    {
        public ChatResponseUpdate Current => new(ChatRole.Assistant, string.Empty);

        public IAsyncEnumerator<ChatResponseUpdate> GetAsyncEnumerator(CancellationToken cancellationToken = default) => this;

        public ValueTask<bool> MoveNextAsync() => ValueTask.FromException<bool>(moveNextException);

        public ValueTask DisposeAsync() => ValueTask.FromException(disposeException);
    }

    private sealed class HangingStream(IReadOnlyList<ChatResponseUpdate>? prefix = null, bool disposeHangs = true)
        : IAsyncEnumerable<ChatResponseUpdate>, IAsyncEnumerator<ChatResponseUpdate>
    {
        private readonly IReadOnlyList<ChatResponseUpdate> _prefix = prefix ?? [];
        private readonly TaskCompletionSource<bool> _moveNextCompletion = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource _disposeCompletion = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _index;

        public ChatResponseUpdate Current { get; private set; } = new(ChatRole.Assistant, string.Empty);

        public IAsyncEnumerator<ChatResponseUpdate> GetAsyncEnumerator(CancellationToken cancellationToken = default) => this;

        public ValueTask<bool> MoveNextAsync()
        {
            if (_index < _prefix.Count)
            {
                Current = _prefix[_index++];
                return ValueTask.FromResult(true);
            }

            return new ValueTask<bool>(_moveNextCompletion.Task);
        }

        public ValueTask DisposeAsync() => disposeHangs ? new(_disposeCompletion.Task) : ValueTask.CompletedTask;
    }

    private sealed class CancellationCleanupStream
        : IAsyncEnumerable<ChatResponseUpdate>, IAsyncEnumerator<ChatResponseUpdate>
    {
        private CancellationToken _cancellationToken;

        public TaskCompletionSource MoveNextStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource CancellationObserved { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource AllowCleanup { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource CleanupCompleted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public ChatResponseUpdate Current => new(ChatRole.Assistant, string.Empty);

        public IAsyncEnumerator<ChatResponseUpdate> GetAsyncEnumerator(CancellationToken cancellationToken = default)
        {
            _cancellationToken = cancellationToken;
            return this;
        }

        public async ValueTask<bool> MoveNextAsync()
        {
            MoveNextStarted.TrySetResult();
            try
            {
                await Task.Delay(Timeout.InfiniteTimeSpan, _cancellationToken);
                return false;
            }
            finally
            {
                CancellationObserved.TrySetResult();
                await AllowCleanup.Task;
                CleanupCompleted.TrySetResult();
            }
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetStreamingResponseAsync_CallerCancellationKeepsProviderOutputOnlyAfterVisibleOutput(bool visibleOutput)
    {
        var blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var first = visibleOutput
            ? new ChatResponseUpdate(ChatRole.Assistant, "partial")
            : new ChatResponseUpdate(ChatRole.Assistant, [new TextReasoningContent("") { ProtectedData = "encrypted" }]);
        var inner = new SequenceChatClient(ct => BlockAfter(first, blocked, ct));
        var history = new AttemptRecorder();
        var identity = new ProviderConversationIdentity(
            "thread", "thread", null, null, "turn", "window", ProviderRequestKind.Turn, 0, "user", null);
        using var request = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, History: history));
        var client = new StreamRetryingChatClient(inner, Options(maxRetries: 1));
        using var cancellation = new CancellationTokenSource();

        var run = CollectAsync(client.GetStreamingResponseAsync(
            [new ChatMessage(ChatRole.User, "hi")],
            cancellationToken: cancellation.Token));
        await blocked.Task.WaitAsync(HangingStreamCompletionTimeout);
        await cancellation.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => run.WaitAsync(HangingStreamCompletionTimeout));

        Assert.Equal([visibleOutput ? "end:attempt-1" : "abort:attempt-1"], history.Events);
    }

    private static async IAsyncEnumerable<ChatResponseUpdate> BlockAfter(
        ChatResponseUpdate update,
        TaskCompletionSource blocked,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        yield return update;
        blocked.TrySetResult();
        await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken);
    }

    private sealed class AttemptRecorder : IProviderConversationHistory
    {
        public List<string> Events { get; } = [];

        public ValueTask AppendLocalInputAsync(IReadOnlyList<ChatMessage> messages, CancellationToken cancellationToken) =>
            ValueTask.CompletedTask;

        public ValueTask HistoryReplacedAsync(
            IReadOnlyList<ChatMessage> messages,
            ChatOptions? options,
            string reason,
            CancellationToken cancellationToken,
            string? coveredThroughTurnId = null) =>
            ValueTask.CompletedTask;

        public void MarkProjectionCovered(IReadOnlyList<ChatMessage> samplingMessages)
        {
        }

        public string? BeginAttempt() => "attempt-1";

        public ValueTask AbortAttemptAsync(string? attemptId, CancellationToken cancellationToken)
        {
            Events.Add($"abort:{attemptId}");
            return ValueTask.CompletedTask;
        }

        public void EndAttempt(string? attemptId) => Events.Add($"end:{attemptId}");

        public bool IsNativeCompacted => false;

        public OpaqueProviderHistorySnapshot CaptureOpaqueSnapshot() => throw new NotSupportedException();
    }
}
