using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Net;
using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class ModelCallTelemetryTests
{
    private const string Provider = "workspace-provider";
    private const string Model = "telemetry-contract-test-model";
    private const string ResolvedModel = "telemetry-contract-test-deployment";
    private const string Duration = "gen_ai.client.inference.duration";
    private const string OperationInput = "gen_ai.client.inference.operation.input_tokens";
    private const string OperationOutput = "gen_ai.client.inference.operation.output_tokens";
    private const string Usage = "gen_ai.client.inference.usage.";
    private const string Cost = "dotcraft.cost.usage";
    private static readonly EffectiveModelRuntime Runtime = new(
        Provider, Model, ModelProviderProtocols.OpenAIResponses, Provider,
        "private credential", "https://private.endpoint", 60, null, new ModelProviderCapabilities());

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(25)]
    public async Task MaintenanceRequestEmitsExactMetricsWithoutContent(int? reportedCost)
    {
        const string ContentSetting = "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT";
        var previousValue = Environment.GetEnvironmentVariable(ContentSetting);
        Environment.SetEnvironmentVariable(ContentSetting, "true");
        try
        {
            using var capture = new Capture();
            using var client = ProviderChatClientAdapters.CreateRequestAdaptedClient(
                new ScriptedClient(reportedCost), new AppConfig(), Runtime);
            await client.GetResponseAsync([new(ChatRole.User, "private user prompt")], new ChatOptions
            {
                Instructions = "private system prompt",
                Tools = [AIFunctionFactory.Create(() => "private tool result", "private_tool", "private definition")],
                StopSequences = ["private stop sequence"]
            });

            var span = Assert.Single(capture.Spans);
            Assert.Equal($"chat {Model}", span.OperationName);
            Assert.Equal(Provider, span.GetTagItem("gen_ai.provider.name"));
            Assert.Equal(Model, span.GetTagItem("gen_ai.request.model"));
            Assert.Equal(ResolvedModel, span.GetTagItem("gen_ai.response.model"));
            Assert.Equal("compaction", span.GetTagItem("dotcraft.request_kind"));
            Assert.Equal(20L, span.GetTagItem("gen_ai.usage.input_tokens"));
            Assert.Equal(3L, span.GetTagItem("gen_ai.usage.cache_write.input_tokens"));
            Assert.Empty(span.Events);
            Assert.DoesNotContain(span.TagObjects, tag => tag.Key is
                "gen_ai.input.messages" or "gen_ai.output.messages" or "gen_ai.system_instructions"
                or "gen_ai.tool.definitions" or "gen_ai.request.stop_sequences");
            Assert.DoesNotContain(span.TagObjects, tag => tag.Value is string value && value.Contains("private"));

            var duration = Assert.Single(capture.Measurements, measurement => measurement.Name == Duration);
            Assert.Equal("s", duration.Unit);
            Assert.True(duration.Value >= 0);
            AssertTags(duration, "gen_ai.operation.name", "gen_ai.provider.name", "gen_ai.request.model", "gen_ai.response.model");
            Assert.Equal("chat", duration.Tags["gen_ai.operation.name"]);
            Assert.Equal(ResolvedModel, duration.Tags["gen_ai.response.model"]);

            var operation = capture.Measurements.Where(measurement => measurement.Name is OperationInput or OperationOutput)
                .ToDictionary(measurement => measurement.Name, measurement => measurement.Value);
            Assert.Equal(20, operation[OperationInput]);
            Assert.Equal(10, operation[OperationOutput]);
            Assert.All(capture.Measurements.Where(measurement => measurement.Name is OperationInput or OperationOutput), measurement =>
            {
                Assert.Equal("{token}", measurement.Unit);
                AssertTags(measurement, "gen_ai.operation.name", "gen_ai.provider.name", "gen_ai.request.model",
                    "gen_ai.response.model");
            });

            var usage = capture.Measurements.Where(measurement => measurement.Name.StartsWith(Usage, StringComparison.Ordinal))
                .ToDictionary(measurement => measurement.Name[Usage.Length..]);
            Assert.Equal(20, usage["input_tokens"].Value);
            Assert.Equal(10, usage["output_tokens"].Value);
            Assert.Equal(4, usage["cache_read.input_tokens"].Value);
            Assert.Equal(3, usage["cache_write.input_tokens"].Value);
            Assert.Equal(2, usage["reasoning.output_tokens"].Value);
            Assert.Equal(5, usage.Count);
            AssertTags(usage["reasoning.output_tokens"], "gen_ai.operation.name", "gen_ai.provider.name",
                "gen_ai.request.model", "gen_ai.response.model");
            Assert.All(usage.Where(entry => entry.Key != "reasoning.output_tokens"), entry =>
            {
                Assert.Equal("{token}", entry.Value.Unit);
                AssertTags(entry.Value, "gen_ai.token.modality", "gen_ai.operation.name", "gen_ai.provider.name",
                    "gen_ai.request.model", "gen_ai.response.model");
                Assert.Equal("unknown", entry.Value.Tags["gen_ai.token.modality"]);
            });

            var costs = capture.Measurements.Where(measurement => measurement.Name == Cost);
            if (reportedCost is { } value)
            {
                var cost = Assert.Single(costs);
                Assert.Equal(value / 100d, cost.Value);
                Assert.Equal("USD", cost.Unit);
                AssertTags(cost, "gen_ai.provider.name", "gen_ai.request.model");
            }
            else
            {
                Assert.Empty(costs);
            }
        }
        finally
        {
            Environment.SetEnvironmentVariable(ContentSetting, previousValue);
        }
    }

    [Theory]
    [InlineData(true, "System.InvalidOperationException")]
    [InlineData(false, "stream_interrupted")]
    public async Task StreamingFailureOrEarlyDisposalRecordsOneError(bool consumeToFailure, string errorType)
    {
        using var capture = new Capture();
        using var client = new ModelCallTelemetryChatClient(new ScriptedClient(null), new AppConfig(), Runtime, ProviderRequestKind.Turn);
        await using (var stream = client.GetStreamingResponseAsync([new(ChatRole.User, "private prompt")]).GetAsyncEnumerator())
        {
            Assert.True(await stream.MoveNextAsync());
            if (consumeToFailure)
                await Assert.ThrowsAsync<InvalidOperationException>(async () => await stream.MoveNextAsync());
        }

        var span = Assert.Single(capture.Spans);
        Assert.Equal("turn", span.GetTagItem("dotcraft.request_kind"));
        Assert.Equal(ActivityStatusCode.Error, span.Status);
        Assert.Equal(errorType, span.GetTagItem("error.type"));
        Assert.Null(span.StatusDescription);
        Assert.Equal(new[] { Duration, OperationInput, OperationOutput }, capture.Measurements.Select(measurement => measurement.Name));
        Assert.All(capture.Measurements, measurement =>
        {
            AssertTags(measurement, "gen_ai.operation.name", "gen_ai.provider.name", "gen_ai.request.model", "error.type");
            Assert.Equal(errorType, measurement.Tags["error.type"]);
        });
        Assert.All(capture.Measurements.Skip(1), measurement => Assert.Equal(0, measurement.Value));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task ProviderErrorOnlyMarksTheCallFailedWithoutExportingErrorContent(bool streaming, bool hasReply)
    {
        using var capture = new Capture();
        var sink = new RecordingEventSink();
        var error = new ErrorContent("private provider error") { ErrorCode = "private provider code" };
        AIContent[] contents = hasReply ? [error, new TextContent("ok")] : [error];
        using var client = new ModelCallTelemetryChatClient(
            new ScriptedClient(null, responseContents: contents), new AppConfig(), Runtime,
            ProviderRequestKind.Turn, new ModelRequestEvents(sink));
        ChatMessage[] messages = [new(ChatRole.User, "test prompt")];

        if (streaming)
        {
            await foreach (var _ in client.GetStreamingResponseAsync(messages))
            {
            }
        }
        else
        {
            await client.GetResponseAsync(messages);
        }

        var span = Assert.Single(capture.Spans);
        var request = Assert.Single(sink.Events, entry => entry.Name == "dotcraft.api_request").Attributes;
        var duration = Assert.Single(capture.Measurements, measurement => measurement.Name == Duration);
        Assert.Equal(hasReply, request["success"]);
        if (hasReply)
        {
            Assert.Equal(ActivityStatusCode.Unset, span.Status);
            Assert.False(request.ContainsKey("error"));
            Assert.False(duration.Tags.ContainsKey("error.type"));
        }
        else
        {
            Assert.Equal(ActivityStatusCode.Error, span.Status);
            Assert.Equal("provider_error", span.GetTagItem("error.type"));
            Assert.Equal("provider_error", request["error"]);
            Assert.Equal("provider_error", duration.Tags["error.type"]);
        }
        Assert.Null(span.StatusDescription);
        Assert.DoesNotContain(request.Values, value => value is string text && text.Contains("private provider"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Fallback_emits_tokens_without_a_single_model_cost_estimate(bool streaming)
    {
        var sink = new RecordingEventSink();
        var runtime = Runtime with { Model = "claude-opus-5-5", Protocol = ModelProviderProtocols.AnthropicMessages };
        var call = new ModelCallTelemetry(runtime, null, ProviderRequestKind.Turn, streaming, sink);
        var metadata = new AdditionalPropertiesDictionary();
        ProviderReportedCost.Require(metadata);
        var usage = new UsageDetails { InputTokenCount = 10, OutputTokenCount = 4 };
        if (streaming)
        {
            call.Observe(new ChatResponseUpdate { AdditionalProperties = metadata });
            call.Observe(new ChatResponseUpdate(ChatRole.Assistant, [new UsageContent(usage)]));
        }
        else
            call.Observe(new ChatResponse(new ChatMessage(ChatRole.Assistant, "answer")) { Usage = usage, AdditionalProperties = metadata });
        call.Stop(new AppConfig());

        var request = Assert.Single(sink.Events, entry => entry.Name == "dotcraft.api_request").Attributes;
        Assert.Equal(10L, request["input_tokens"]);
        Assert.False(request.ContainsKey("cost_usd"));
    }

    [Fact]
    public async Task PromptEventsCompareOnlyThePreviousShapeAcrossClientsAndModels()
    {
        var sink = new RecordingEventSink();
        var events = new ModelRequestEvents(sink);
        using var first = new ModelCallTelemetryChatClient(
            new ScriptedClient(0), new AppConfig(), Runtime, ProviderRequestKind.Turn, events, "thread_1", "test-channel");
        using var next = new ModelCallTelemetryChatClient(
            new ScriptedClient(null), new AppConfig(), Runtime with { Model = "next-model" },
            ProviderRequestKind.Turn, events, "thread_1", "test-channel");

        var options = new ChatOptions
        {
            Instructions = "private instruction",
            Tools = [AIFunctionFactory.Create(() => "private tool output", "private_tool", "private schema")]
        };
        var messages = new[] { new ChatMessage(ChatRole.System, "private system message"), new(ChatRole.User, "private user prompt") };
        await first.GetResponseAsync(messages, options);
        await next.GetResponseAsync(messages, options);
        Assert.Single(sink.Events, entry => entry.Name == "dotcraft.system_prompt");

        var differentTools = options.Clone();
        differentTools.Tools = [AIFunctionFactory.Create(() => "private tool output", "private_tool", "different private schema")];
        await next.GetResponseAsync(messages, differentTools);
        await next.GetResponseAsync(messages, options);
        await next.GetResponseAsync([new(ChatRole.System, "different private system message")], options);
        using var otherThread = new ModelCallTelemetryChatClient(
            new ScriptedClient(null), new AppConfig(), Runtime, ProviderRequestKind.Turn, events, "thread_2", "test-channel");
        await otherThread.GetResponseAsync(messages, options);

        var prompts = sink.Events.Where(entry => entry.Name == "dotcraft.system_prompt").Select(entry => entry.Attributes).ToArray();
        Assert.Equal(5, prompts.Length);
        Assert.Equal("thread_1", prompts[0]["gen_ai.conversation.id"]);
        Assert.Equal("test-channel", prompts[0]["dotcraft.channel"]);
        Assert.Equal((long)("private instruction".Length + "private system message".Length), prompts[0]["system_prompt_length"]);
        Assert.Equal(1, prompts[0]["tool_count"]);
        Assert.Matches("^sha256:[0-9a-f]{64}$", Assert.IsType<string>(prompts[0]["system_prompt_hash"]));
        Assert.Matches("^sha256:[0-9a-f]{64}$", Assert.IsType<string>(prompts[0]["tool_schema_hash"]));
        Assert.Equal(prompts[0]["system_prompt_hash"], prompts[1]["system_prompt_hash"]);
        Assert.NotEqual(prompts[0]["tool_schema_hash"], prompts[1]["tool_schema_hash"]);
        Assert.Equal(prompts[0]["tool_schema_hash"], prompts[2]["tool_schema_hash"]);
        Assert.NotEqual(prompts[0]["system_prompt_hash"], prompts[3]["system_prompt_hash"]);
        Assert.Equal("thread_2", prompts[4]["gen_ai.conversation.id"]);

        var requests = sink.Events.Where(entry => entry.Name == "dotcraft.api_request").Select(entry => entry.Attributes).ToArray();
        Assert.Equal(6, requests.Length);
        Assert.Equal(true, requests[0]["success"]);
        Assert.Equal("turn", requests[0]["request_kind"]);
        Assert.Equal(20L, requests[0]["input_tokens"]);
        Assert.Equal(3L, requests[0]["cache_write_input_tokens"]);
        Assert.Equal(0d, requests[0]["cost_usd"]);
        Assert.False(requests[1].ContainsKey("cost_usd"));
        Assert.Equal("next-model", requests[1]["gen_ai.request.model"]);
        Assert.DoesNotContain(sink.Events.SelectMany(entry => entry.Attributes),
            attribute => attribute.Value is string value && value.Contains("private"));
    }

    [Fact]
    public async Task ApiRequestFailureIncludesHttpStatusButNotProviderErrorBody()
    {
        var sink = new RecordingEventSink();
        using var client = ProviderChatClientAdapters.CreateRequestAdaptedClient(
            new ScriptedClient(null, new HttpRequestException("private provider error", null, HttpStatusCode.BadRequest)),
            new AppConfig(), Runtime, events: new ModelRequestEvents(sink), threadId: "thread_1");

        await Assert.ThrowsAsync<HttpRequestException>(() => client.GetResponseAsync([new(ChatRole.User, "private user text")]));

        var attributes = Assert.Single(sink.Events, entry => entry.Name == "dotcraft.api_request").Attributes;
        Assert.Equal("compaction", attributes["request_kind"]);
        Assert.Equal(false, attributes["success"]);
        Assert.Equal(400, attributes["status_code"]);
        Assert.Equal("System.Net.Http.HttpRequestException", attributes["error"]);
        Assert.False(attributes.ContainsKey("input_tokens"));
        Assert.False(attributes.ContainsKey("cost_usd"));
        Assert.DoesNotContain(attributes, attribute => attribute.Value is string value && value.Contains("private"));
    }

    private sealed class RecordingEventSink : ITelemetryEventSink
    {
        public bool IsEnabled => true;
        public List<(string Name, Dictionary<string, object?> Attributes)> Events { get; } = [];

        public void Write(string name, IReadOnlyList<KeyValuePair<string, object?>> attributes) =>
            Events.Add((name, attributes.ToDictionary()));
    }

    private static void AssertTags(Measurement measurement, params string[] expected)
    {
        Assert.Equal(expected.Order(), measurement.Tags.Keys.Order());
        Assert.Equal(Provider, measurement.Tags["gen_ai.provider.name"]);
        Assert.Equal(Model, measurement.Tags["gen_ai.request.model"]);
    }

    private sealed record Measurement(string Name, string? Unit, double Value, Dictionary<string, object?> Tags);

    private sealed class Capture : IDisposable
    {
        private readonly ActivityListener _activities;
        private readonly MeterListener _meter = new();
        private readonly AsyncLocal<bool> _inTest = new() { Value = true };

        public List<Activity> Spans { get; } = [];
        public List<Measurement> Measurements { get; } = [];

        public Capture()
        {
            _activities = new ActivityListener
            {
                ShouldListenTo = source => source.Name == "DotCraft",
                Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
                ActivityStopped = span =>
                {
                    if (_inTest.Value && (string?)span.GetTagItem("gen_ai.request.model") == Model)
                        Spans.Add(span);
                }
            };
            ActivitySource.AddActivityListener(_activities);
            _meter.InstrumentPublished = (instrument, listener) =>
            {
                if (instrument.Meter.Name == "DotCraft")
                    listener.EnableMeasurementEvents(instrument);
            };
            _meter.SetMeasurementEventCallback<long>((instrument, value, tags, _) => Record(instrument, value, tags));
            _meter.SetMeasurementEventCallback<double>((instrument, value, tags, _) => Record(instrument, value, tags));
            _meter.Start();
        }

        private void Record(Instrument instrument, double value, ReadOnlySpan<KeyValuePair<string, object?>> tags)
        {
            if (!_inTest.Value)
                return;
            foreach (var tag in tags)
            {
                if (tag is { Key: "gen_ai.request.model", Value: Model })
                {
                    Measurements.Add(new(instrument.Name, instrument.Unit, value, tags.ToArray().ToDictionary()));
                    break;
                }
            }
        }

        public void Dispose()
        {
            _meter.Dispose();
            _activities.Dispose();
        }
    }

    private sealed class ScriptedClient(
        int? reportedCost,
        HttpRequestException? error = null,
        AIContent[]? responseContents = null) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            if (error is not null)
                return Task.FromException<ChatResponse>(error);
            var response = new ChatResponse(new ChatMessage(
                ChatRole.Assistant, responseContents ?? [new TextContent("private assistant response")]))
            {
                ModelId = ResolvedModel,
                FinishReason = ChatFinishReason.Stop,
                Usage = new UsageDetails
                {
                    InputTokenCount = 20,
                    OutputTokenCount = 10,
                    CachedInputTokenCount = 4,
                    ReasoningTokenCount = 2
                },
                AdditionalProperties = new() { ["cache_creation_input_tokens"] = 3L }
            };
            if (reportedCost is { } cents)
                ProviderReportedCost.Attach(response, cents / 100m);
            return Task.FromResult(response);
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await Task.Yield();
            if (responseContents is not null)
            {
                foreach (var content in responseContents)
                    yield return new ChatResponseUpdate(ChatRole.Assistant, [content]);
                yield break;
            }

            yield return new ChatResponseUpdate(ChatRole.Assistant, "private reply");
            throw new InvalidOperationException("private provider body");
        }

        public object? GetService(Type serviceType, object? serviceKey = null) =>
            serviceType == typeof(ChatClientMetadata) ? new ChatClientMetadata("private provider metadata") : null;

        public void Dispose() { }
    }
}
