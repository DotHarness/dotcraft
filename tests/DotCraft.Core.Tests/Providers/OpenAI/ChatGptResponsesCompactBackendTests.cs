using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;
using OpenAI.Responses;
using DotCraft.Sessions;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Core.Tests.Agents;

public sealed class ChatGptResponsesCompactBackendTests
{
    [Theory]
    [InlineData(ModelProviderAuthMethods.ChatGptOAuth, ModelProviderProtocols.OpenAIResponses, HistoryMode.Server, 1, true)]
    [InlineData(ModelProviderAuthMethods.ApiKey, ModelProviderProtocols.OpenAIResponses, HistoryMode.Server, 1, false)]
    [InlineData(ModelProviderAuthMethods.ChatGptOAuth, ModelProviderProtocols.OpenAIChatCompletions, HistoryMode.Server, 1, false)]
    [InlineData(ModelProviderAuthMethods.ChatGptOAuth, ModelProviderProtocols.OpenAIResponses, HistoryMode.Client, 1, false)]
    [InlineData(ModelProviderAuthMethods.ChatGptOAuth, ModelProviderProtocols.OpenAIResponses, HistoryMode.Server, 0, false)]
    public void Eligibility_MatchesRuntimeHistoryMatrix(
        string authMethod,
        string protocol,
        HistoryMode historyMode,
        int schemaVersion,
        bool expected)
    {
        var runtime = new EffectiveModelRuntime(
            "provider",
            "model",
            protocol,
            "Provider",
            string.Empty,
            "https://example.test",
            30,
            MaxOutputTokens: null,
            ModelProviderCapabilities.ForProtocol(protocol),
            AuthMethod: authMethod);

        Assert.Equal(
            expected,
            ChatGptResponsesCompactEligibility.IsEligible(runtime, historyMode.ToString(), schemaVersion));
    }

    [Fact]
    public void RequestBuilder_LiteReusesOrdinaryStreamingShape()
    {
        var input = new ProviderNativeCompactionInput(
            [new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"hello"}]}"""))],
            CoveredMessageCount: 1,
            CoveredThroughTurnId: "turn_1");
        var tool = AIFunctionFactory.Create(
            (string value) => value,
            name: "echo",
            description: "Echo a value.");
        var options = new ChatOptions
        {
            ModelId = "gpt-test",
            Instructions = "stay concise",
            Tools = [tool],
            AllowMultipleToolCalls = true,
            MaxOutputTokens = 123,
            ResponseFormat = ChatResponseFormat.Json,
            Reasoning = new ReasoningOptions
            {
                Effort = ReasoningEffort.High,
                Output = ReasoningOutput.Summary
            },
            AdditionalProperties = new AdditionalPropertiesDictionary
            {
                [ResponsesToolSearchMapper.PromptCacheKeyAdditionalProperty] = "cache-key"
            },
            RawRepresentationFactory = _ =>
            {
                var raw = new CreateResponseOptions();
                ResponsesToolSearchMapper.PatchResponseServiceTier(raw, "priority");
                return raw;
            }
        };

        var body = ChatGptResponsesCompactRequestBuilder.Build(
            "gpt-test",
            input,
            [new ChatMessage(ChatRole.User, "hello")],
            options,
            useResponsesLite: true,
            new NoopChatClient());
        var wire = JsonSerializer.SerializeToElement(
            body,
            ChatGptResponsesCompactJson.Options);

        Assert.Equal(
            [
                "include",
                "input",
                "model",
                "parallel_tool_calls",
                "prompt_cache_key",
                "reasoning",
                "service_tier",
                "store",
                "stream",
                "text"
            ],
            wire.EnumerateObject()
                .Select(property => property.Name)
                .Order(StringComparer.Ordinal)
                .ToArray());
        Assert.Equal("priority", body.ServiceTier);
        Assert.Equal("cache-key", body.PromptCacheKey);
        Assert.False(body.ParallelToolCalls);
        Assert.Equal("high", body.Reasoning?.GetProperty("effort").GetString());
        Assert.Equal("all_turns", body.Reasoning?.GetProperty("context").GetString());
        Assert.Equal(
            ["additional_tools", "message", "message", "compaction_trigger"],
            body.Input.Select(item => item.GetProperty("type").GetString()!).ToArray());
        Assert.True(wire.GetProperty("stream").GetBoolean());
        Assert.False(wire.GetProperty("store").GetBoolean());
        Assert.True(wire.TryGetProperty("include", out _));
        Assert.False(wire.TryGetProperty("client_metadata", out _));
        Assert.False(wire.TryGetProperty("max_output_tokens", out _));
    }

    [Fact]
    public void RequestBuilder_OmitsEmptyInstructionsAndTools()
    {
        var input = new ProviderNativeCompactionInput(
            [new ProviderHistoryItem("input:0", ReadObject("""{"type":"retained","provider_only":true}"""))],
            CoveredMessageCount: 1,
            CoveredThroughTurnId: "turn_1");
        var body = ChatGptResponsesCompactRequestBuilder.Build(
            "gpt-test",
            input,
            [new ChatMessage(ChatRole.User, "neutral history")],
            new ChatOptions { Instructions = "   ", Tools = [] },
            useResponsesLite: true);
        var wire = JsonSerializer.SerializeToElement(
            body,
            ChatGptResponsesCompactJson.Options);

        Assert.Null(body.Tools);
        Assert.False(body.ParallelToolCalls);
        Assert.Equal(
            ["retained", "compaction_trigger"],
            body.Input.Select(item => item.GetProperty("type").GetString()!).ToArray());
        Assert.False(wire.TryGetProperty("instructions", out _));
        Assert.False(wire.TryGetProperty("tools", out _));
    }

    [Fact]
    public void RequestBuilder_StandardUsesInstructionPrefixWithTopLevelToolsAndParallelCapability()
    {
        var input = new ProviderNativeCompactionInput(
            [new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"hello"}]}"""))],
            CoveredMessageCount: 1,
            CoveredThroughTurnId: "turn_1");
        var tool = AIFunctionFactory.Create(
            (string value) => value,
            name: "echo",
            description: "Echo a value.");
        var options = new ChatOptions
        {
            Instructions = "stay concise",
            Tools = [tool],
            AllowMultipleToolCalls = true,
            Reasoning = new ReasoningOptions { Effort = ReasoningEffort.High }
        };

        var body = ChatGptResponsesCompactRequestBuilder.Build(
            "gpt-test",
            input,
            [new ChatMessage(ChatRole.User, "hello")],
            options,
            useResponsesLite: false);

        Assert.Equal("stay concise", body.Input[0].GetProperty("content")[0].GetProperty("text").GetString());
        Assert.StartsWith("msg_", body.Input[0].GetProperty("id").GetString());
        Assert.False(JsonSerializer.SerializeToElement(body, ChatGptResponsesCompactJson.Options)
            .TryGetProperty("instructions", out _));
        Assert.NotEmpty(Assert.IsType<List<JsonElement>>(body.Tools));
        Assert.True(body.ParallelToolCalls);
        Assert.Equal("high", body.Reasoning?.GetProperty("effort").GetString());
        Assert.False(body.Reasoning?.TryGetProperty("context", out _) ?? false);
        Assert.Equal(
            ["message", "message", "compaction_trigger"],
            body.Input.Select(item => item.GetProperty("type").GetString()!).ToArray());
    }

    [Fact]
    public async Task Backend_RetainsInputAndRawCompactionFieldsWithoutFallback()
    {
        var bridge = new FakeBridge(
            new ProviderNativeCompactionInput(
                [new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[]}"""))],
                1,
                "turn_1"),
            estimatedTokens: 42);
        var transport = new FakeTransport(
            """
            {
              "responseId": "compact_response_1",
              "responseModel": "backend-model",
              "inputTokens": 100,
              "outputTokens": 10,
              "cachedInputTokens": 20,
              "output": [
                {"type":"retained","provider_field":{"value":1}},
                {"type":"compaction","encrypted_content":"YWJjZA==","future_field":{"value":1}}
              ]
            }
            """);
        const string Model = "native-compact-telemetry-test";
        var spans = new ConcurrentQueue<Activity>();
        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "DotCraft",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = span =>
            {
                if (span.OperationName == $"chat {Model}")
                    spans.Enqueue(span);
            }
        };
        ActivitySource.AddActivityListener(listener);
        var runtime = new EffectiveModelRuntime(
            "configured-provider", Model, ModelProviderProtocols.OpenAIResponses, "Test",
            string.Empty, string.Empty, 60, null, new ModelProviderCapabilities());
        var backend = new ProviderNativeCompactionBackend(
            "openai-responses-compact",
            new OpenAIResponsesCompactor(Model, useResponsesLite: false, transport,
                rawRepresentationClient: new NoopChatClient()),
            tokens => Threshold(tokens),
            runtime, new AppConfig());

        var result = await backend.ExecuteAsync(
            new CompactionExecutionRequest(
                CompactionTrigger.Auto,
                CompactionPhase.MidTurn,
                [new ChatMessage(ChatRole.User, "hello")],
                "thread_1",
                100,
                null,
                Options: new ChatOptions
                {
                    RawRepresentationFactory = _ =>
                    {
                        var raw = new CreateResponseOptions();
                        ResponsesToolSearchMapper.PatchResponseServiceTier(raw, "priority");
                        return raw;
                    }
                },
                ProviderBridge: bridge),
            CancellationToken.None);

        Assert.Equal(CompactionOutcome.Partial, result.Status.Outcome);
        Assert.True(result.Status.EstimatedTokensAfter > 0);
        var replacement = Assert.IsType<CompactionReplacement.ProviderNative>(result.Replacement);
        Assert.Equal(["message", "compaction"], replacement.Items.Select(ReadType));
        Assert.Equal(1, replacement.Items[1].GetProperty("future_field").GetProperty("value").GetInt32());
        Assert.Equal(1, transport.CallCount);
        Assert.Equal("priority", transport.RequestedServiceTier);
        Assert.Null(ProviderRequestServiceTierScope.Current);
        Assert.Equal(1, bridge.CaptureCount);

        var span = Assert.Single(spans);
        Assert.Equal("compaction", span.GetTagItem("dotcraft.request_kind"));
        Assert.Equal("configured-provider", span.GetTagItem("gen_ai.provider.name"));
        Assert.Equal("backend-model", span.GetTagItem("gen_ai.response.model"));
        Assert.Equal(100L, span.GetTagItem("gen_ai.usage.input_tokens"));
        Assert.Equal(10L, span.GetTagItem("gen_ai.usage.output_tokens"));
        Assert.Equal(20L, span.GetTagItem("gen_ai.usage.cache_read.input_tokens"));
    }

    [Fact]
    public async Task Compactor_TruncatesTrailingToolOutputsToFitRequestLimit()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        var bigOutput = new string('x', 40_000);
        var input = new ProviderNativeCompactionInput(
            [
                new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"start"}]}""")),
                new ProviderHistoryItem("input:1", ReadObject("""{"type":"function_call","call_id":"call_1","name":"read","arguments":"{}"}""")),
                new ProviderHistoryItem("input:2", ReadObject($$"""{"type":"function_call_output","call_id":"call_1","output":"{{bigOutput}}"}"""))
            ],
            1,
            "turn_1",
            RequestTokenLimit: 2_000);

        await new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
            .CompactAsync(input, [], null, CancellationToken.None);

        var request = transport.LastRequest!.Input;
        Assert.Equal(["message", "function_call", "function_call_output", "compaction_trigger"], request.Select(ReadType));
        Assert.Equal(ResponsesCompactRequestFitter.TruncatedOutputNotice, request[2].GetProperty("output").GetString());
    }

    [Fact]
    public async Task Compactor_TruncatesOlderToolOutputsInsideTheNewestTurn()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        var bigOutput = new string('x', 40_000);
        var input = new ProviderNativeCompactionInput(
            [
                new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"start"}]}""")),
                new ProviderHistoryItem("input:1", ReadObject("""{"type":"function_call","call_id":"call_a","name":"read","arguments":"{}"}""")),
                new ProviderHistoryItem("input:2", ReadObject($$"""{"type":"function_call_output","call_id":"call_a","output":"{{bigOutput}}"}""")),
                new ProviderHistoryItem("input:3", ReadObject("""{"type":"function_call","call_id":"call_b","name":"read","arguments":"{}"}""")),
                new ProviderHistoryItem("input:4", ReadObject("""{"type":"function_call_output","call_id":"call_b","output":"small"}"""))
            ],
            1,
            "turn_1",
            RequestTokenLimit: 2_000);

        await new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
            .CompactAsync(input, [], null, CancellationToken.None);

        var request = transport.LastRequest!.Input;
        Assert.Equal(6, request.Count);
        Assert.Equal(ResponsesCompactRequestFitter.TruncatedOutputNotice, request[2].GetProperty("output").GetString());
        Assert.Equal("call_a", request[2].GetProperty("call_id").GetString());
    }

    [Fact]
    public async Task Compactor_DropsOldestTurnsToFitRequestButRetainsCompleteInput()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        var bigAnswer = new string('x', 40_000);
        var input = new ProviderNativeCompactionInput(
            [
                new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"old"}]}""")),
                new ProviderHistoryItem("input:1", ReadObject($$"""{"type":"message","role":"assistant","content":[{"type":"output_text","text":"{{bigAnswer}}"}]}""")),
                new ProviderHistoryItem("input:2", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"latest"}]}"""))
            ],
            3,
            "turn_2",
            RequestTokenLimit: 2_000);

        var replacement = await new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
            .CompactAsync(input, [], null, CancellationToken.None);

        var request = transport.LastRequest!.Input;
        Assert.Equal(["message", "compaction_trigger"], request.Select(ReadType));
        Assert.Contains("latest", request[0].GetRawText());
        Assert.Equal(["message", "message", "compaction"], replacement.Items.Select(item => ReadType(item.Payload)));
        Assert.Contains("old", replacement.Items[0].Payload.GetRawText());
    }

    [Fact]
    public async Task Compactor_RefitsSmallerAfterProviderRejectsForContextLength()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        transport.Rejections.Enqueue(new InvalidOperationException(
            "context_length_exceeded: Your input exceeds the context window of this model."));
        var input = OverflowingInput();

        var replacement = await new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
            .CompactAsync(input, [], null, CancellationToken.None);

        Assert.Equal(2, transport.CallCount);
        Assert.Equal(["message", "message", "message", "compaction_trigger"], transport.Requests[0].Input.Select(ReadType));
        Assert.Equal(["message", "compaction_trigger"], transport.Requests[1].Input.Select(ReadType));
        Assert.Contains("latest", transport.Requests[1].Input[0].GetRawText());
        Assert.Equal(input.CoveredThroughTurnId, replacement.CoveredThroughTurnId);
        Assert.Contains("old", replacement.Items[0].Payload.GetRawText());
    }

    [Fact]
    public async Task Compactor_FailsWithTheProviderErrorAfterFourContextLengthRejections()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        for (var i = 0; i < 4; i++)
            transport.Rejections.Enqueue(new InvalidOperationException("context_length_exceeded"));
        var input = new ProviderNativeCompactionInput(
            [
                new ProviderHistoryItem("input:0", ReadObject($$"""{"type":"message","role":"user","content":[{"type":"input_text","text":"u1 {{new string('a', 16_000)}}"}]}""")),
                new ProviderHistoryItem("input:1", ReadObject($$"""{"type":"message","role":"user","content":[{"type":"input_text","text":"u2 {{new string('b', 16_000)}}"}]}""")),
                new ProviderHistoryItem("input:2", ReadObject($$"""{"type":"message","role":"user","content":[{"type":"input_text","text":"u3 {{new string('c', 16_000)}}"}]}""")),
                new ProviderHistoryItem("input:3", ReadObject($$"""{"type":"message","role":"user","content":[{"type":"input_text","text":"u4 {{new string('d', 16_000)}}"}]}"""))
            ],
            4,
            "turn_4");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
                .CompactAsync(input, [], null, CancellationToken.None));

        Assert.Equal("context_length_exceeded", error.Message);
        Assert.Equal(4, transport.CallCount);
        Assert.Equal([5, 4, 3, 2], transport.Requests.Select(request => request.Input.Count));
    }

    [Fact]
    public async Task Compactor_StopsRetryingWhenRequestCannotShrinkFurther()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        transport.Rejections.Enqueue(new InvalidOperationException("context_length_exceeded"));
        var input = new ProviderNativeCompactionInput(
            [new ProviderHistoryItem("input:0", ReadObject($$"""{"type":"message","role":"user","content":[{"type":"input_text","text":"{{new string('x', 40_000)}}"}]}"""))],
            1,
            "turn_1");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
                .CompactAsync(input, [], null, CancellationToken.None));

        Assert.Equal("context_length_exceeded", error.Message);
        Assert.Equal(1, transport.CallCount);
    }

    [Theory]
    [InlineData(ProviderCompactionPhase.PreTurn, 0, 1)]
    [InlineData(ProviderCompactionPhase.PostTurn, 5, 3)]
    public async Task Compactor_StopsAtStreamRetryLimit(ProviderCompactionPhase phase, int limit, int expectedCalls)
    {
        var transport = new FakeTransport(CompactionResponseJson);
        for (var i = 0; i < expectedCalls; i++)
            transport.Rejections.Enqueue(new IOException("Connection reset"));
        var compactor = new OpenAIResponsesCompactor("gpt-test", false, transport, streamMaxRetries: limit);
        var input = OverflowingInput() with { Phase = phase };

        await Assert.ThrowsAsync<IOException>(() => compactor.CompactAsync(input, [], null, CancellationToken.None));
        Assert.Equal(expectedCalls, transport.CallCount);
    }

    [Fact]
    public async Task Compactor_CancelsDuringProviderRetryWait()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        var failure = new ProviderFailure(ProviderFailureKind.InternalServerError, ServerRetryAfter: TimeSpan.FromMinutes(1));
        transport.Rejections.Enqueue(new ProviderFailureException(failure, new IOException()));
        using var cancellation = new CancellationTokenSource();
        var compactor = new OpenAIResponsesCompactor("gpt-test", false, transport);
        var pending = compactor.CompactAsync(OverflowingInput(), [], null, cancellation.Token);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(1, transport.CallCount);
    }

    [Fact]
    public async Task Compactor_InputRefitDoesNotResetStreamRetryBudget()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        transport.Rejections.Enqueue(new IOException("First disconnect"));
        transport.Rejections.Enqueue(new InvalidOperationException("context_length_exceeded"));
        transport.Rejections.Enqueue(new IOException("Second disconnect"));
        var compactor = new OpenAIResponsesCompactor("gpt-test", false, transport, streamMaxRetries: 1);

        await Assert.ThrowsAsync<IOException>(() => compactor.CompactAsync(OverflowingInput(), [], null, CancellationToken.None));
        Assert.Equal([4, 4, 2], transport.Requests.Select(request => request.Input.Count));
    }

    [Fact]
    public async Task Compactor_DoesNotRetryOtherProviderErrors()
    {
        var transport = new FakeTransport(CompactionResponseJson);
        transport.Rejections.Enqueue(new InvalidOperationException("rate_limit_exceeded"));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new OpenAIResponsesCompactor("gpt-test", useResponsesLite: false, transport)
                .CompactAsync(OverflowingInput(), [], null, CancellationToken.None));

        Assert.Equal(1, transport.CallCount);
    }

    [Theory]
    [InlineData("prompt is too long: 210,000 tokens > 200000 maximum", 210_000, 200_000)]
    [InlineData("This model's maximum context length is 128000 tokens. However, your messages resulted in 130500 tokens.", 130_500, 128_000)]
    public void OverflowTokenCounts_ReadMeasuredAndMaximum(string message, long measured, long maximum)
    {
        Assert.True(CompactionErrors.TryGetOverflowTokenCounts(new InvalidOperationException(message), out var actualMeasured, out var actualMaximum));
        Assert.Equal((measured, maximum), (actualMeasured, actualMaximum));
    }

    private static ProviderNativeCompactionInput OverflowingInput() => new(
        [
            new ProviderHistoryItem("input:0", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"old"}]}""")),
            new ProviderHistoryItem("input:1", ReadObject($$"""{"type":"message","role":"assistant","content":[{"type":"output_text","text":"{{new string('x', 40_000)}}"}]}""")),
            new ProviderHistoryItem("input:2", ReadObject("""{"type":"message","role":"user","content":[{"type":"input_text","text":"latest"}]}"""))
        ],
        3,
        "turn_2");

    [Theory]
    [InlineData("""{"output":null}""")]
    [InlineData("""{"output":[1]}""")]
    public void ValidateOutput_RejectsInvalidWindows(string json)
    {
        var response = JsonSerializer.Deserialize<ChatGptResponsesCompactResponse>(
            json,
            ChatGptResponsesCompactJson.Options)!;
        var error = Assert.Throws<InvalidDataException>(
            () => OpenAIResponsesCompactor.ValidateOutput(response));
        Assert.Contains("provider_compaction_invalid_response", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ProviderHistoryCapture_IsReadOnlyAndPhaseAware()
    {
        var appendCount = 0;
        var context = CreateContext(
            new ProviderHistorySnapshot(
                "window_1",
                "window_1",
                [Entry("old", """{"type":"message","role":"user","content":[]}""")],
                "turn_1"),
            coveredMessages: [new ChatMessage(ChatRole.User, "old")],
            appendAsync: (_, _) =>
            {
                appendCount++;
                return Task.CompletedTask;
            });
        var messages = new[]
        {
            new ChatMessage(ChatRole.User, "old"),
            new ChatMessage(ChatRole.User, "new")
        };

        var preTurn = await ((IProviderCompactionBridge)context).CaptureInputAsync(
            ProviderCompactionPhase.PreTurn,
            messages,
            options: null,
            CancellationToken.None);
        var midTurn = await ((IProviderCompactionBridge)context).CaptureInputAsync(
            ProviderCompactionPhase.MidTurn,
            messages,
            options: null,
            CancellationToken.None);

        Assert.Single(preTurn.Items);
        Assert.Equal(1, preTurn.CoveredMessageCount);
        Assert.Equal(2, midTurn.Items.Count);
        Assert.Equal(2, midTurn.CoveredMessageCount);
        Assert.Equal(0, appendCount);
        Assert.Single(context.CaptureSnapshot().Entries);
    }

    [Fact]
    public async Task ProviderHistoryNativeCoverage_UsesNormalizedSamplingProjection()
    {
        var rawBaseline = new List<ChatMessage>
        {
            new(
                ChatRole.Assistant,
                [
                    new FunctionCallContent("call-1", "read_file", new Dictionary<string, object?>()),
                    new FunctionCallContent("call-2", "read_file", new Dictionary<string, object?>())
                ]),
            new(
                ChatRole.Tool,
                [new FunctionResultContent("call-1", "first result")]),
            new(
                ChatRole.Tool,
                [new FunctionResultContent("call-2", "second result")])
        };
        var context = CreateContext(
            new ProviderHistorySnapshot(
                "window_1",
                "window_1",
                [Entry("old", """{"type":"message","role":"user","content":[]}""")],
                "turn_1"),
            coveredMessages: rawBaseline);
        var nextMessages = new List<ChatMessage>(rawBaseline)
        {
            new(ChatRole.User, "continue")
        };

        var preTurn = await ((IProviderCompactionBridge)context).CaptureInputAsync(
            ProviderCompactionPhase.PreTurn,
            nextMessages,
            options: null,
            CancellationToken.None);
        Assert.Equal(2, preTurn.CoveredMessageCount);

        await ((IProviderCompactionBridge)context).ReplaceAsync(
            new ProviderNativeCompactionReplacement(
                ProviderHistorySchema.OpenAIResponsesProtocol,
                [new ProviderHistoryItem("compact:0", ReadObject("""{"type":"compaction","encrypted_content":"YWJj"}"""))],
                preTurn.CoveredMessageCount,
                "turn_1",
                EstimatedTokensAfter: 10),
            CancellationToken.None);

        Assert.True(context.TryEstimateActiveNativeContextTokens(nextMessages, options: null, out var tokens));
        Assert.True(tokens > 0);
    }

    [Fact]
    public async Task ProviderHistoryNativeInstall_PublishesOnlyAfterDurableReplacement()
    {
        ProviderHistoryReplacedPayload? persisted = null;
        ProviderHistorySnapshot? snapshotDuringCommit = null;
        string? reconciledWindow = null;
        OpenAIResponsesProviderHistoryContext? context = null;
        context = CreateContext(
            new ProviderHistorySnapshot(
                "window_1",
                "window_1",
                [Entry("old", """{"type":"message","role":"user","content":[]}""")],
                "turn_1"),
            coveredMessages: [new ChatMessage(ChatRole.User, "old")],
            replaceAsync: (payload, _) =>
            {
                snapshotDuringCommit = context!.CaptureSnapshot();
                persisted = payload;
                return Task.CompletedTask;
            },
            reconcileAsync: (_, committed, _) =>
            {
                reconciledWindow = committed;
                return Task.CompletedTask;
            });
        var replacement = new ProviderNativeCompactionReplacement(
            ProviderHistorySchema.OpenAIResponsesProtocol,
            [
                new ProviderHistoryItem("compact:0", ReadObject("""{"type":"retained","unknown":true}""")),
                new ProviderHistoryItem("compact:1", ReadObject("""{"type":"compaction","encrypted_content":"YWJj"}"""))
            ],
            CoveredMessageCount: 2,
            CoveredThroughTurnId: "turn_2",
            EstimatedTokensAfter: 10);

        await ((IProviderCompactionBridge)context).ReplaceAsync(replacement, CancellationToken.None);

        Assert.Equal("window_1", snapshotDuringCommit!.ContextWindowId);
        Assert.NotNull(persisted);
        Assert.Equal(ProviderHistoryReasons.RemoteCompaction, persisted!.Reason);
        Assert.Equal(2, persisted.Entries.Count);
        Assert.Equal(persisted.ContextWindowId, reconciledWindow);
        var installed = context.CaptureSnapshot();
        Assert.True(installed.IsNativeCompacted);
        Assert.Equal(persisted.ContextWindowId, installed.ContextWindowId);
        Assert.Equal(["retained", "compaction"], installed.Entries.Select(entry => ReadType(entry.Item)));
    }

    [Fact]
    public async Task ProviderHistoryNativeInstall_PersistFailureKeepsPreviousGeneration()
    {
        var context = CreateContext(
            new ProviderHistorySnapshot(
                "window_1",
                "window_1",
                [Entry("old", """{"type":"message","role":"user","content":[]}""")],
                "turn_1"),
            coveredMessages: [new ChatMessage(ChatRole.User, "old")],
            replaceAsync: (_, _) => throw new IOException("write failed"));
        var replacement = new ProviderNativeCompactionReplacement(
            ProviderHistorySchema.OpenAIResponsesProtocol,
            [new ProviderHistoryItem("compact:0", ReadObject("""{"type":"compaction","encrypted_content":"YWJj"}"""))],
            1,
            "turn_1",
            10);

        await Assert.ThrowsAsync<IOException>(
            async () => await ((IProviderCompactionBridge)context).ReplaceAsync(replacement, CancellationToken.None));

        var snapshot = context.CaptureSnapshot();
        Assert.Equal("window_1", snapshot.ContextWindowId);
        Assert.False(snapshot.IsNativeCompacted);
        Assert.Equal("message", ReadType(Assert.Single(snapshot.Entries).Item));
    }

    [Fact]
    public void ProviderHistoryReplay_RestoresNativeGenerationAndUnknownItems()
    {
        var replacement = new ProviderHistoryReplacedPayload
        {
            SchemaVersion = ProviderHistorySchema.CurrentSchemaVersion,
            ThreadId = "thread_1",
            Protocol = ProviderHistorySchema.OpenAIResponsesProtocol,
            GenerationId = "window_2",
            ContextWindowId = "window_2",
            CoveredThroughTurnId = "turn_1",
            Reason = ProviderHistoryReasons.RemoteCompaction,
            Entries =
            [
                Entry("retained", """{"type":"retained","provider_only":{"x":1}}"""),
                Entry("future", """{"type":"future_compaction","encrypted_content":"YWJj"}""")
            ]
        };

        var snapshot = ProviderHistoryReplayer.Replay(
            "thread_1",
            "window_1",
            new HashSet<string>(["turn_1"], StringComparer.Ordinal),
            [
                new ThreadRolloutRecord
                {
                    Kind = RolloutKinds.ProviderHistoryReplaced,
                    ProviderHistoryReplaced = replacement
                }
            ]);

        Assert.True(snapshot.IsNativeCompacted);
        Assert.Equal("window_2", snapshot.ContextWindowId);
        Assert.Equal(["retained", "future_compaction"], snapshot.Entries.Select(entry => ReadType(entry.Item)));
        Assert.Equal(1, snapshot.Entries[0].Item.GetProperty("provider_only").GetProperty("x").GetInt32());
    }

    private static OpenAIResponsesProviderHistoryContext CreateContext(
        ProviderHistorySnapshot snapshot,
        IReadOnlyList<ChatMessage> coveredMessages,
        Func<ProviderHistoryItemsAppendedPayload, CancellationToken, Task>? appendAsync = null,
        Func<ProviderHistoryReplacedPayload, CancellationToken, Task>? replaceAsync = null,
        Func<string, string, CancellationToken, Task>? reconcileAsync = null) =>
        new(
            new ProviderConversationIdentity(
                "thread_1",
                "thread_1",
                ParentThreadId: null,
                ForkedFromThreadId: null,
                TurnId: "turn_2",
                ContextWindowId: snapshot.ContextWindowId,
                ProviderRequestKind.Compaction,
                TurnStartedAtUnixMs: 1,
                ThreadSource: "test",
                SubagentKind: null),
            "openai",
            snapshot,
            coveredMessages,
            appendAsync,
            replaceAsync,
            abortAsync: null,
            reconcileAsync);

    private static ProviderHistoryEntry Entry(string id, string json) =>
        new()
        {
            EntryId = id,
            Item = ReadObject(json)
        };

    private static JsonElement ReadObject(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private const string CompactionResponseJson =
        """{"id":"compact_response_1","output":[{"type":"compaction","encrypted_content":"YWJj"}]}""";

    private static string? ReadType(JsonElement item) =>
        item.GetProperty("type").GetString();

    private static CompactionThreshold Threshold(long tokens) =>
        new(tokens, 80, 85, 90, 100, Math.Max(0, 1 - tokens / 100d));

    private sealed class FakeTransport(string responseJson) : IChatGptResponsesCompactTransport
    {
        public int CallCount { get; private set; }

        public ChatGptResponsesCompactRequest? LastRequest { get; private set; }
        public string? RequestedServiceTier { get; private set; }

        public List<ChatGptResponsesCompactRequest> Requests { get; } = [];
        public Queue<Exception> Rejections { get; } = new();

        public Task<ChatGptResponsesCompactResponse> CompactAsync(
            ChatGptResponsesCompactRequest requestBody,
            CancellationToken cancellationToken)
        {
            CallCount++;
            LastRequest = requestBody;
            Requests.Add(requestBody);
            RequestedServiceTier = ProviderRequestServiceTierScope.Current;
            if (Rejections.TryDequeue(out var rejection))
                return Task.FromException<ChatGptResponsesCompactResponse>(rejection);
            return Task.FromResult(
                JsonSerializer.Deserialize<ChatGptResponsesCompactResponse>(
                    responseJson,
                    ChatGptResponsesCompactJson.Options)!);
        }
    }

    private sealed class FakeBridge(
        ProviderNativeCompactionInput input,
        long estimatedTokens) : IProviderCompactionBridge
    {
        public int CaptureCount { get; private set; }

        public ValueTask<ProviderNativeCompactionInput> CaptureInputAsync(
            ProviderCompactionPhase phase,
            IReadOnlyList<ChatMessage> messages,
            ChatOptions? options,
            CancellationToken cancellationToken)
        {
            CaptureCount++;
            return ValueTask.FromResult(input);
        }

        public ValueTask ReplaceAsync(
            ProviderNativeCompactionReplacement replacement,
            CancellationToken cancellationToken) =>
            ValueTask.CompletedTask;

        public long EstimateContextTokens(
            ProviderNativeCompactionInput snapshot,
            IReadOnlyList<ChatMessage> pendingTail,
            ChatOptions? options) =>
            estimatedTokens;
    }

    private sealed class NoopChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation]
            CancellationToken cancellationToken = default)
        {
            await Task.CompletedTask;
            yield break;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
