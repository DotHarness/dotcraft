using System.Net;
using System.Text;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class AnthropicSdkResponseTests
{
    [Theory]
    [InlineData("schema_enforcement_failed", false)]
    [InlineData("schema_enforcement_failed", true)]
    [InlineData("server_timeout", false)]
    [InlineData("server_timeout", true)]
    public async Task Failed_generation_is_terminal(string reason, bool streaming)
    {
        var body = streaming
            ? Event("""{"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":5,"output_tokens":0}}}""")
                + Event($$$"""{"type":"message_delta","delta":{"stop_reason":"{{{reason}}}"},"usage":{"output_tokens":4}}""")
                + Event("""{"type":"message_stop"}""")
            : $$$"""{"id":"msg","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":"{{{reason}}}","usage":{"input_tokens":5,"output_tokens":4}}""";
        using var handler = new ResponseHandler(streaming, body);
        using var http = new HttpClient(handler);
        using var client = Client(http);

        var error = await Assert.ThrowsAsync<ProviderFailureException>(() => Send(client, streaming));

        Assert.Equal(reason, error.Failure.ProviderErrorCode);
        Assert.True(error.Failure.IsTerminal);
    }

    [Fact]
    public async Task Server_timeout_does_not_execute_pending_tools_or_retry()
    {
        var body = Event("""{"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":5,"output_tokens":0}}}""")
            + Event("""{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call","name":"probe","input":{}}}""")
            + Event("""{"type":"content_block_stop","index":0}""")
            + Event("""{"type":"message_delta","delta":{"stop_reason":"server_timeout"},"usage":{"output_tokens":4}}""")
            + Event("""{"type":"message_stop"}""");
        using var handler = new ResponseHandler(true, body);
        using var http = new HttpClient(handler);
        using var client = new StreamingFunctionInvokingChatClient(Client(http));
        var invoked = false;
        var options = new ChatOptions { Tools = [AIFunctionFactory.Create(() => invoked = true, "probe")] };

        await Assert.ThrowsAsync<ProviderFailureException>(() => Send(client, true, options));

        Assert.False(invoked);
        Assert.Equal(1, handler.Requests);
    }

    [Fact]
    public async Task Failed_tool_replays_with_the_same_error_flag_after_history_reload()
    {
        const string body = """
            {"id":"msg","type":"message","role":"assistant","model":"test-model",
             "content":[{"type":"thinking","thinking":"review","signature":"signed"},{"type":"text","text":"done"}],
             "stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":4}}
            """;
        using var handler = new ResponseHandler(false, body);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        ChatMessage[] history =
        [
            new(ChatRole.User, "Probe"),
            new(ChatRole.Assistant, [new FunctionCallContent("call", "probe", new Dictionary<string, object?>())]),
            new(ChatRole.Tool, [new FunctionResultContent("call", "failed") { Exception = new InvalidOperationException() }])
        ];
        var response = await Send(client, false, messages: history);
        var result = handler.Request.GetProperty("messages")[2].GetProperty("content")[0];
        Assert.True(result.GetProperty("is_error").GetBoolean());

        var restored = history.Concat(response.Messages)
            .Select(message => ModelHistoryJson.Decode(ModelHistoryJson.Encode(message))).ToArray();
        await Send(client, false, messages: [.. restored, new(ChatRole.User, "Continue")]);

        var messages = handler.Request.GetProperty("messages");
        Assert.True(JsonElement.DeepEquals(result, messages[2].GetProperty("content")[0]));
        Assert.Equal("signed", messages[3].GetProperty("content")[0].GetProperty("signature").GetString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Thinking_usage_preserves_inclusive_output_and_reasoning_counts(bool streaming)
    {
        using var handler = new ResponseHandler(streaming);
        using var http = new HttpClient(handler);
        using var client = Client(http);

        var response = await Send(client, streaming);

        Assert.Equal(12, response.Usage?.InputTokenCount);
        Assert.Equal(8, response.Usage?.OutputTokenCount);
        Assert.Equal(5, response.Usage?.ReasoningTokenCount);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Json_schema_without_required_is_sent_as_structured_output(bool streaming)
    {
        var schema = JsonSerializer.Deserialize<JsonElement>(
            """{"type":"object","properties":{"answer":{"type":"string"}},"additionalProperties":false}""");
        using var handler = new ResponseHandler(streaming);
        using var http = new HttpClient(handler);
        using var client = Client(http);

        await Send(client, streaming, new ChatOptions { ResponseFormat = new ChatResponseFormatJson(schema) });

        var format = handler.Request.GetProperty("output_config").GetProperty("format");
        Assert.Equal("json_schema", format.GetProperty("type").GetString());
        Assert.True(JsonElement.DeepEquals(schema, format.GetProperty("schema")));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Completed_server_tool_preserves_input_and_error_on_continuation_and_reload(bool streaming)
    {
        const string toolUse = """{"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{"query":"test"}}""";
        const string toolResult = """
            {"type":"web_search_tool_result","tool_use_id":"srvtoolu_1","content":{"type":"web_search_tool_result_error","error_code":"future_search_error"}}
            """;
        var pausedMessage = streaming
            ? $$$$"""
                event: message_start
                data: {"type":"message_start","message":{"id":"msg_pause","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":12,"output_tokens":0}}}

                event: content_block_start
                data: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{}}}

                event: content_block_delta
                data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"query\":"}}

                event: content_block_delta
                data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\"test\"}"}}

                event: content_block_stop
                data: {"type":"content_block_stop","index":0}

                event: content_block_start
                data: {"type":"content_block_start","index":1,"content_block":{{{{toolResult}}}} }

                event: content_block_stop
                data: {"type":"content_block_stop","index":1}

                event: message_delta
                data: {"type":"message_delta","delta":{"stop_reason":"pause_turn"},"usage":{"output_tokens":8}}

                event: message_stop
                data: {"type":"message_stop"}
                """ + "\n\n"
            : $$$$"""
                {"id":"msg_pause","type":"message","role":"assistant","model":"test-model",
                 "content":[{{{{toolUse}}}},{{{{toolResult}}}}],
                 "stop_reason":"pause_turn","usage":{"input_tokens":12,"output_tokens":8}}
                """;
        using var handler = new ResponseHandler(streaming, firstMessage: pausedMessage);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        ChatMessage prompt = new(ChatRole.User, "Probe");

        var paused = await Send(client, streaming, messages: [prompt]);

        Assert.Equal("pause_turn", paused.FinishReason?.Value);
        var message = Assert.Single(paused.Messages);
        var result = Assert.Single(message.Contents.OfType<WebSearchToolResultContent>());
        var error = Assert.IsType<ErrorContent>(Assert.Single(result.Outputs!));
        Assert.Equal("future_search_error", error.ErrorCode);

        await Send(client, streaming, messages: [prompt, message]);
        AssertReplay(handler.Request);

        var restored = ModelHistoryJson.Decode(ModelHistoryJson.Encode(message));
        await Send(client, streaming, messages: [prompt, restored, new(ChatRole.User, "Continue")]);
        AssertReplay(handler.Request);

        static void AssertReplay(JsonElement request)
        {
            var replay = request.GetProperty("messages")[1].GetProperty("content");
            Assert.Equal(2, replay.GetArrayLength());
            Assert.True(JsonElement.DeepEquals(JsonElement.Parse(toolUse), replay[0]));
            Assert.True(JsonElement.DeepEquals(JsonElement.Parse(toolResult), replay[1]));
        }
    }

    [Fact]
    public async Task Streamed_cited_text_preserves_block_boundaries_before_signed_thinking_on_reload()
    {
        const string citation = """
            {"type":"web_search_result_location","cited_text":"42","encrypted_index":"opaque","title":"Answer","url":"https://example.invalid"}
            """;
        var events = $$$$"""
            event: message_start
            data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":12,"output_tokens":0}}}

            event: content_block_start
            data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

            event: content_block_delta
            data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Answer: "}}

            event: content_block_stop
            data: {"type":"content_block_stop","index":0}

            event: content_block_start
            data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":"","citations":[]}}

            event: content_block_delta
            data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"42"}}

            event: content_block_delta
            data: {"type":"content_block_delta","index":1,"delta":{"type":"citations_delta","citation":{{{{citation}}}} }}

            event: content_block_stop
            data: {"type":"content_block_stop","index":1}

            event: content_block_start
            data: {"type":"content_block_start","index":2,"content_block":{"type":"thinking","thinking":"","signature":""}}

            event: content_block_delta
            data: {"type":"content_block_delta","index":2,"delta":{"type":"thinking_delta","thinking":"Check"}}

            event: content_block_delta
            data: {"type":"content_block_delta","index":2,"delta":{"type":"signature_delta","signature":"signed"}}

            event: content_block_stop
            data: {"type":"content_block_stop","index":2}

            event: message_delta
            data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":8}}

            event: message_stop
            data: {"type":"message_stop"}
            """ + "\n\n";
        using var handler = new ResponseHandler(streaming: true, firstMessage: events);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        ChatMessage prompt = new(ChatRole.User, "Probe");

        var response = await client.GetStreamingResponseAsync([prompt]).ToAgentResponseAsync();
        var message = Assert.Single(response.Messages);
        var restored = ModelHistoryJson.Decode(ModelHistoryJson.Encode(message));
        await Send(client, streaming: true, messages: [prompt, restored, new(ChatRole.User, "Continue")]);

        var blocks = handler.Request.GetProperty("messages")[1].GetProperty("content");
        Assert.Equal(3, blocks.GetArrayLength());
        Assert.Equal("Answer: ", blocks[0].GetProperty("text").GetString());
        Assert.Equal("42", blocks[1].GetProperty("text").GetString());
        Assert.True(JsonElement.DeepEquals(JsonElement.Parse(citation), Assert.Single(blocks[1].GetProperty("citations").EnumerateArray())));
        Assert.Equal("signed", blocks[2].GetProperty("signature").GetString());
    }

    [Fact]
    public async Task Pending_server_tool_is_sent_only_on_live_pause_continuation()
    {
        const string pausedMessage = """
            {"id":"msg_pause","type":"message","role":"assistant","model":"test-model",
             "content":[{"type":"text","text":"Searching"},
                        {"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{"query":"test"}}],
             "stop_reason":"pause_turn","usage":{"input_tokens":12,"output_tokens":8}}
            """;
        using var handler = new ResponseHandler(streaming: false, firstMessage: pausedMessage);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        ChatMessage prompt = new(ChatRole.User, "Probe");
        var response = await client.GetResponseAsync([prompt]);
        var paused = Assert.Single(response.Messages);

        await client.GetResponseAsync([prompt, paused]);
        var live = handler.Request.GetProperty("messages")[1].GetProperty("content");
        Assert.Equal("srvtoolu_1", live[1].GetProperty("id").GetString());

        var restored = ModelHistoryJson.Decode(ModelHistoryJson.Encode(paused));
        await client.GetResponseAsync([prompt, restored]);
        var replay = handler.Request.GetProperty("messages")[1].GetProperty("content");
        Assert.Equal("Searching", Assert.Single(replay.EnumerateArray()).GetProperty("text").GetString());
    }

    [Fact]
    public async Task Fast_mode_sends_the_expected_beta_header()
    {
        using var handler = new ResponseHandler(streaming: false);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        using var scope = ProviderPipelineOptionsScope.Push(new(Runtime, null, null, false, "Fast", false, null));

        await Send(client, streaming: false);

        Assert.Equal("fast", handler.Request.GetProperty("speed").GetString());
        Assert.Contains("fast-mode-2026-02-01", handler.BetaHeaders);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Fallback_discards_declined_tool_calls_before_invocation_and_replay(bool servingTool)
    {
        var body = Event("""{"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"first","content":[],"stop_reason":null,"usage":{"input_tokens":5,"output_tokens":0}}}""")
            + Tool(0, "declined")
            + Event("""{"type":"content_block_start","index":1,"content_block":{"type":"fallback","from":{"model":"first"},"to":{"model":"second"},"trigger":{"type":"refusal"}}}""")
            + Event("""{"type":"content_block_stop","index":1}""")
            + Event("""{"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}""")
            + Event("""{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"answer"}}""")
            + Event("""{"type":"content_block_stop","index":2}""")
            + (servingTool ? Tool(3, "serving") : "")
            + Event($$$"""{"type":"message_delta","delta":{"stop_reason":"{{{(servingTool ? "tool_use" : "end_turn")}}}"},"usage":{"output_tokens":4}}""")
            + Event("""{"type":"message_stop"}""");
        using var handler = new ResponseHandler(true, body);
        using var http = new HttpClient(handler);
        using var client = new StreamingFunctionInvokingChatClient(Client(http));
        var invoked = new List<string>();
        var options = new ChatOptions
        {
            Tools =
            [
                AIFunctionFactory.Create(() => invoked.Add("declined"), "declined"),
                AIFunctionFactory.Create(() => invoked.Add("serving"), "serving")
            ]
        };

        var response = await client.GetResponseAsync([new ChatMessage(ChatRole.User, "Probe")], options);

        Assert.Equal(servingTool ? ["serving"] : Array.Empty<string>(), invoked);
        var contents = response.Messages.SelectMany(message => message.Contents).ToList();
        Assert.Single(contents.OfType<ModelFallbackContent>());
        Assert.DoesNotContain(contents.OfType<FunctionCallContent>(), call => call.CallId == "declined");
        if (servingTool)
        {
            Assert.Contains("server-side-fallback-2026-07-01", handler.BetaHeaders);
            Assert.False(handler.Request.TryGetProperty("speed", out _));
            var messages = handler.Request.GetProperty("messages");
            Assert.DoesNotContain("declined", messages.GetRawText());
            Assert.Equal("serving", messages[2].GetProperty("content")[0].GetProperty("tool_use_id").GetString());
        }

        static string Tool(int index, string name) =>
            Event($$$"""{"type":"content_block_start","index":{{{index}}},"content_block":{"type":"tool_use","id":"{{{name}}}","name":"{{{name}}}","input":{} } }""")
            + Event($$$"""{"type":"content_block_stop","index":{{{index}}} }""");
    }

    private static string Event(string json) => $"event: {JsonElement.Parse(json).GetProperty("type")}\ndata: {json}\n\n";

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Fallback_replays_only_serving_thinking_with_beta_for_live_and_reloaded_history(bool streaming)
    {
        const string handover = """
            {"type":"fallback","from":{"model":"first"},"to":{"model":"second"},"trigger":{"type":"refusal","category":null}}
            """;
        var body = streaming
            ? Event("""{"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"second","content":[],"stop_reason":null,"usage":{"input_tokens":5,"output_tokens":0}}}""")
                + Thinking(0, "first")
                + Event($$$"""{"type":"content_block_start","index":1,"content_block":{{{handover}}} }""")
                + Event("""{"type":"content_block_stop","index":1}""")
                + Thinking(2, "second")
                + Event("""{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}""")
                + Event("""{"type":"message_stop"}""")
            : $$$"""
                {"id":"msg","type":"message","role":"assistant","model":"second","content":[
                {"type":"thinking","thinking":"first","signature":"sig-first"},{{{handover}}},
                {"type":"thinking","thinking":"second","signature":"sig-second"}],
                "stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":4}}
                """;
        using var handler = new ResponseHandler(streaming, body);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        ChatMessage prompt = new(ChatRole.User, "Probe");
        var response = streaming
            ? await client.GetStreamingResponseAsync([prompt]).ToAgentResponseAsync()
            : await client.GetResponseAsync([prompt]);
        var live = Assert.Single(response.Messages);
        var restored = ModelHistoryJson.Decode(ModelHistoryJson.Encode(live));
        Assert.DoesNotContain("server-side-fallback-2026-07-01", handler.BetaHeaders);
        using var scope = ProviderPipelineOptionsScope.Push(new(Runtime, null, null, false, "Fast", false, null));
        foreach (var message in new[] { live, restored })
        {
            await Send(client, streaming, messages: [prompt, message, new(ChatRole.User, "Continue")]);
            var blocks = handler.Request.GetProperty("messages")[1].GetProperty("content");
            Assert.Contains("server-side-fallback-2026-07-01", handler.BetaHeaders);
            Assert.Contains("fast-mode-2026-02-01", handler.BetaHeaders);
            Assert.Equal(2, blocks.GetArrayLength());
            Assert.True(JsonElement.DeepEquals(JsonElement.Parse(handover), blocks[0]));
            Assert.Equal("sig-second", blocks[1].GetProperty("signature").GetString());
        }

        static string Thinking(int index, string text) =>
            Event($$$"""{"type":"content_block_start","index":{{{index}}},"content_block":{"type":"thinking","thinking":"","signature":""}}""")
            + Event($$$"""{"type":"content_block_delta","index":{{{index}}},"delta":{"type":"thinking_delta","thinking":"{{{text}}}"}}""")
            + Event($$$"""{"type":"content_block_delta","index":{{{index}}},"delta":{"type":"signature_delta","signature":"sig-{{{text}}}"}}""")
            + Event($$$"""{"type":"content_block_stop","index":{{{index}}} }""");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Fallback_counts_each_sampling_iteration_once_and_keeps_the_serving_context(bool streaming)
    {
        const string usage = """
            {"input_tokens":7,"cache_read_input_tokens":2,"cache_creation_input_tokens":1,"output_tokens":4,"iterations":[{"type":"message","model":"first","input_tokens":3,"cache_read_input_tokens":5,"cache_creation_input_tokens":2,"output_tokens":1},{"type":"compaction","input_tokens":100,"output_tokens":50},{"type":"fallback_message","model":"test-model","input_tokens":7,"cache_read_input_tokens":2,"cache_creation_input_tokens":1,"output_tokens":4}]}
            """;
        var body = streaming
            ? $$$$"""
                event: message_start
                data: {"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":7,"output_tokens":0}}}

                event: message_delta
                data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{{{{usage}}}} }

                event: message_stop
                data: {"type":"message_stop"}
                """ + "\n\n"
            : $$$$"""
                {"id":"msg","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":"end_turn","usage":{{{{usage}}}} }
                """;
        using var handler = new ResponseHandler(streaming, body);
        using var http = new HttpClient(handler);
        using var client = Client(http);
        var expected = new TokenUsageSnapshot(20, 5, 7, 0, 3);
        if (streaming)
        {
            var updates = await client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Probe")]).ToListAsync();
            Assert.Contains(updates, update => ProviderReportedCost.IsRequired(update.AdditionalProperties));
            var content = Assert.Single(updates.SelectMany(update => update.Contents).OfType<UsageContent>());
            Assert.Equal(expected, TokenUsageExtractor.FromUsageContent(content));
            Assert.Equal(new ProviderContextUsage(14, 10), ProviderContextUsage.TryGet(content));
        }
        else
        {
            var response = await Send(client, streaming: false);
            Assert.True(ProviderReportedCost.IsRequired(response.AdditionalProperties));
            Assert.Equal(expected, TokenUsageExtractor.FromResponse(response));
        }

        var observer = AnthropicHttpUsageObserver.CreateAuto();
        foreach (var value in Encoding.UTF8.GetBytes(body))
            observer.Append([value]);
        observer.Complete();
        Assert.Equal(new ProviderHttpUsage(20, 5, 7, 3), observer.Usage);
    }

    [Theory]
    [InlineData(HttpStatusCode.OK, ProviderFailureKind.ResponseStreamDisconnected)]
    [InlineData(HttpStatusCode.TooManyRequests, ProviderFailureKind.RateLimitExceeded)]
    public async Task Stalled_response_body_preserves_failure_kind_without_sdk_retries(
        HttpStatusCode status, ProviderFailureKind expected)
    {
        using var handler = new StalledHandler(status);
        using var http = new HttpClient(handler);
        using var client = new AnthropicClientProvider(new Transport(http))
            .CreateChatClient(Runtime with { NetworkTimeoutSeconds = 1 });

        var error = await Record.ExceptionAsync(() => Send(client, streaming: false).WaitAsync(TimeSpan.FromSeconds(6)));

        Assert.NotNull(error);
        var failure = AnthropicProviderFailureClassifier.Instance.Classify(error);
        Assert.Equal(expected, failure.Kind);
        Assert.Equal(1, handler.Requests);
        if (status == HttpStatusCode.OK)
            Assert.IsAssignableFrom<OperationCanceledException>(error);
        else
            Assert.Equal((int)status, failure.HttpStatus);
    }

    private sealed class StalledHandler(HttpStatusCode status) : HttpMessageHandler
    {
        public int Requests { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests++;
            var stream = new System.IO.Pipelines.Pipe().Reader.AsStream();
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StreamContent(stream) });
        }
    }

    private static readonly EffectiveModelRuntime Runtime = new("test", "test-model", ModelProviderProtocols.AnthropicMessages,
        "Test", "test-key", "https://example.invalid", 10, 1024,
        ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.AnthropicMessages));

    private static IChatClient Client(HttpClient http) =>
        new AnthropicClientProvider(new Transport(http)).CreateChatClient(Runtime);

    private sealed class Transport(HttpClient client) : IProviderHttpTransport
    {
        public HttpClient CreateClient(string providerId, Uri providerEndpoint) => client;
    }

    private static async Task<ChatResponse> Send(
        IChatClient client, bool streaming, ChatOptions? options = null, ChatMessage[]? messages = null)
    {
        messages ??= [new(ChatRole.User, "Probe")];
        if (!streaming)
            return await client.GetResponseAsync(messages, options);
        var updates = new List<ChatResponseUpdate>();
        await foreach (var update in client.GetStreamingResponseAsync(messages, options))
            updates.Add(update);
        return updates.ToChatResponse();
    }

    private sealed class ResponseHandler(bool streaming, string? firstMessage = null) : HttpMessageHandler
    {
        private string? _firstMessage = firstMessage;

        public int Requests { get; private set; }
        public JsonElement Request { get; private set; }
        public string[] BetaHeaders { get; private set; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests++;
            BetaHeaders = request.Headers.TryGetValues("anthropic-beta", out var betas)
                ? betas.SelectMany(value => value.Split(',', StringSplitOptions.TrimEntries)).ToArray()
                : [];
            Request = JsonSerializer.Deserialize<JsonElement>(await request.Content!.ReadAsStringAsync(cancellationToken));
            const string message = """{"id":"msg_1","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":"end_turn","usage":{"input_tokens":12,"output_tokens":8,"output_tokens_details":{"thinking_tokens":5}}}""";
            var body = _firstMessage ?? (streaming
                ? """
                    event: message_start
                    data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"test-model","content":[],"stop_reason":null,"usage":{"input_tokens":12,"output_tokens":0}}}

                    event: message_delta
                    data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":12,"output_tokens":8,"output_tokens_details":{"thinking_tokens":5}}}

                    event: message_stop
                    data: {"type":"message_stop"}
                    """ + "\n\n"
                : message);
            _firstMessage = null;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, streaming ? "text/event-stream" : "application/json")
            };
        }
    }
}
