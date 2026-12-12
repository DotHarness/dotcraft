using System.ClientModel.Primitives;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using OpenAI.Responses;
using Xunit;

#pragma warning disable OPENAI001, MAAI001, MEAI001

namespace DotCraft.Tests.Agents;

public sealed class PersistentReasoningRequestTests
{
    [Fact]
    public void Subscription_SendsDisabledEffort_OnStandardAndLiteBodies()
    {
        using var scope = Push(ModelProviderAuthMethods.ChatGptOAuth);

        var body = StandardBody();
        Assert.Equal("disabled", body["reasoning"]?["effort"]?.GetValue<string>());

        var lite = JsonNode.Parse(OpenAIResponsesLiteRequestMapper.BuildWireBody(
            BinaryData.FromString(body.ToJsonString()), "install-test"))!;
        Assert.Equal("disabled", lite["reasoning"]?["effort"]?.GetValue<string>());
    }

    [Fact]
    public void Subscription_CompactRequest_SendsDisabledEffort()
    {
        using var scope = Push(ModelProviderAuthMethods.ChatGptOAuth);
        var chatOptions = new ChatOptions();
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);
        var input = new ProviderNativeCompactionInput(
            [new ProviderHistoryItem("item-1", JsonSerializer.SerializeToElement(new { type = "message", role = "user", content = "hi" }))],
            CoveredMessageCount: 1,
            CoveredThroughTurnId: "turn-1");

        var compact = ChatGptResponsesCompactRequestBuilder.Build(
            "gpt-6.3-astra", input, [new ChatMessage(ChatRole.User, "hi")], chatOptions, useResponsesLite: false);

        Assert.NotNull(compact.Reasoning);
        Assert.Equal("disabled", compact.Reasoning.Value.GetProperty("effort").GetString());
    }

    [Fact]
    public void ApiKey_SendsExperimentalPersistentDeadline_HostedClock_NoEffort_AndNoTruncation()
    {
        using var scope = Push(ModelProviderAuthMethods.ApiKey);
        var chatOptions = new ChatOptions
        {
            RawRepresentationFactory = _ => new CreateResponseOptions
            {
                TruncationMode = ResponseTruncationMode.Auto
            }
        };
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);

        var mapped = ResponsesToolSearchMapper.MapResponseRequest(
            "gpt-6.3-astra",
            [new ChatMessage(ChatRole.User, "hello")],
            chatOptions,
            rawRepresentationClient: new EmptyChatClient());
        var body = JsonNode.Parse(mapped.SdkBody.ToString())!.AsObject();

        Assert.Equal("24h", body["reasoning"]?["experimental"]?["persistent"]?["deadline"]?.GetValue<string>());
        Assert.Null(body["reasoning"]?["effort"]);
        Assert.Null(body["truncation"]);
        var tools = Assert.IsType<JsonArray>(body["tools"]);
        Assert.Contains(tools, node => node?["type"]?.GetValue<string>() == "clock");
    }

    [Fact]
    public void ApiKey_AppendsConfigurationUpdate_OnlyWhenLessThan12HoursRemain()
    {
        using var scope = Push(ModelProviderAuthMethods.ApiKey);
        var chatOptions = new ChatOptions();
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);

        var deadline = new DateTimeOffset(2026, 12, 13, 14, 0, 0, TimeSpan.Zero);
        var history = new JsonArray
        {
            new JsonObject { ["type"] = "message", ["role"] = "user", ["content"] = "work" },
            new JsonObject
            {
                ["type"] = "reasoning_deadline",
                ["id"] = "rd_1",
                ["deadline"] = deadline.ToString("O"),
                ["reason"] = "activated"
            }
        };

        var at12Hours = ResponsesToolSearchMapper.MapResponseRequest(
            "gpt-6.3-astra", [], chatOptions, canonicalInput: history, utcNow: deadline - TimeSpan.FromHours(12));
        var inputAt12 = JsonNode.Parse(at12Hours.SdkBody.ToString())!["input"]!.AsArray();
        Assert.DoesNotContain(inputAt12, item => item?["type"]?.GetValue<string>() == "configuration_update");

        var under12Hours = ResponsesToolSearchMapper.MapResponseRequest(
            "gpt-6.3-astra", [], chatOptions, canonicalInput: history, utcNow: deadline - TimeSpan.FromHours(12) + TimeSpan.FromSeconds(1));
        var inputUnder12 = JsonNode.Parse(under12Hours.SdkBody.ToString())!["input"]!.AsArray();
        var renewal = Assert.IsType<JsonObject>(inputUnder12[^1]);
        Assert.Equal("configuration_update", renewal["type"]?.GetValue<string>());
        Assert.Equal("24h", renewal["reasoning"]?["experimental"]?["persistent"]?["deadline"]?.GetValue<string>());

        var updatedHistory = history.DeepClone().AsArray();
        updatedHistory.Add(new JsonObject
        {
            ["type"] = "reasoning_deadline",
            ["id"] = "rd_2",
            ["deadline"] = (deadline + TimeSpan.FromHours(12)).ToString("O"),
            ["reason"] = "updated"
        });
        var afterRenewal = ResponsesToolSearchMapper.MapResponseRequest(
            "gpt-6.3-astra", [], chatOptions, canonicalInput: updatedHistory, utcNow: deadline - TimeSpan.FromHours(11));
        var inputAfterRenewal = JsonNode.Parse(afterRenewal.SdkBody.ToString())!["input"]!.AsArray();
        Assert.DoesNotContain(inputAfterRenewal, item => item?["type"]?.GetValue<string>() == "configuration_update");
    }

    [Fact]
    public async Task ApiKey_ServerTimingItems_StayInCanonicalHistory_AndReplayInOrder()
    {
        using var scope = Push(ModelProviderAuthMethods.ApiKey);
        var identity = new ProviderConversationIdentity("thread-1", "thread-1", null, null, "turn-1", "win-1", ProviderRequestKind.Turn, 0, "test", null);
        var history = new OpenAIResponsesProviderHistoryContext(
            identity,
            "openai",
            new ProviderHistorySnapshot("gen-1", "win-1", [], null),
            [],
            appendAsync: null,
            replaceAsync: null,
            abortAsync: null);
        using var requestScope = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, history));

        var transport = new ScriptedResponsesTransport(
            OutputItemDone(0, 1, new { type = "reasoning_deadline", id = "rd_1", deadline = "2026-12-13T14:00:00Z", reason = "activated" }),
            OutputItemDone(1, 2, new { type = "current_time_reminder", id = "ctr_1", current_time = "2026-12-12T14:00:00Z" }),
            OutputItemDone(2, 3, new { type = "clock_call", id = "cc_1", call_id = "call_clock_1" }),
            OutputItemDone(3, 4, new { type = "clock_call_output", id = "cco_1", call_id = "call_clock_1", output = "2026-12-12T14:20:00Z" }),
            OutputItemDone(4, 5, new
            {
                type = "message",
                id = "msg_1",
                status = "completed",
                role = "assistant",
                content = new[] { new { type = "output_text", text = "done", annotations = Array.Empty<object>() } }
            }),
            TerminalResponse(6, incomplete: false, incompleteReason: null));

        var sdk = new ResponsesClient("sk-test");
        using var client = new OpenAIResponsesToolSearchChatClient(sdk, "gpt-6.3-astra", new EmptyChatClient(), transport);
        var chatOptions = new ChatOptions();
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);

        await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "start")], chatOptions))
        {
        }

        var nextInput = await history.PrepareInputAsync(
            [new ChatMessage(ChatRole.User, "start"), new ChatMessage(ChatRole.User, "continue")],
            chatOptions,
            CancellationToken.None);

        var types = nextInput.Input.Select(node => node?["type"]?.GetValue<string>() ?? "").ToArray();
        Assert.Equal(
            ["message", "reasoning_deadline", "current_time_reminder", "clock_call", "clock_call_output", "message", "message"],
            types);
        Assert.Equal("2026-12-13T14:00:00Z", nextInput.Input[1]?["deadline"]?.GetValue<string>());
        Assert.Equal("2026-12-12T14:00:00Z", nextInput.Input[2]?["current_time"]?.GetValue<string>());
        Assert.Equal("call_clock_1", nextInput.Input[3]?["call_id"]?.GetValue<string>());
        Assert.Equal("2026-12-12T14:20:00Z", nextInput.Input[4]?["output"]?.GetValue<string>());
    }

    [Fact]
    public async Task ApiKey_IncompleteReasoningDeadlineExceeded_ThrowsOtherProviderFailureNamingDeadline()
    {
        using var scope = Push(ModelProviderAuthMethods.ApiKey);
        var transport = new ScriptedResponsesTransport(
            OutputItemDone(0, 1, new { type = "reasoning_deadline", id = "rd_1", deadline = "2026-12-13T14:00:00Z", reason = "activated" }),
            TerminalResponse(2, incomplete: true, incompleteReason: "reasoning_deadline_exceeded"));

        var sdk = new ResponsesClient("sk-test");
        using var client = new OpenAIResponsesToolSearchChatClient(sdk, "gpt-6.3-astra", new EmptyChatClient(), transport);
        var chatOptions = new ChatOptions();
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);

        var error = await Assert.ThrowsAsync<ProviderFailureException>(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "start")], chatOptions))
            {
            }
        });

        Assert.Equal(ProviderFailureKind.Other, error.Failure.Kind);
        Assert.True(error.Failure.IsTerminal);
        Assert.Equal("reasoning_deadline_exceeded", error.Failure.ProviderErrorCode);
        Assert.Contains("2026-12-13T14:00:00Z", error.Message);

        var classified = new OpenAIProviderFailureClassifier(isSubscriptionBackend: false).Classify(error);
        Assert.Equal(ProviderFailureKind.Other, classified.Kind);
        Assert.Contains("2026-12-13T14:00:00Z", classified.Message);
    }

    internal static JsonObject StandardBody()
    {
        var chatOptions = new ChatOptions();
        ProviderReasoningOptions.Apply(chatOptions, true, ProviderReasoningEffort.Persistent, ReasoningOutput.Full);
        var options = ResponsesToolSearchMapper.CreateResponseOptions(
            "gpt-6.3-astra", [new ChatMessage(ChatRole.User, "hello")], chatOptions);
        return JsonNode.Parse(ModelReaderWriter.Write(options).ToString())!.AsObject();
    }

    internal static IDisposable Push(string authMethod)
    {
        var runtime = new EffectiveModelRuntime(
            "test", "gpt-6.3-astra", ModelProviderProtocols.OpenAIResponses, "test", "test-key",
            ModelProviderDefaults.DefaultOpenAIEndpoint, 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
            AuthMethod: authMethod);
        return ProviderPipelineOptionsScope.Push(
            new ProviderPipelineOptions(runtime, "Persistent", "Full", true, "Standard", false, null));
    }

    private static StreamingResponseUpdate OutputItemDone(int outputIndex, int sequenceNumber, object item)
    {
        var json = JsonSerializer.Serialize(new
        {
            type = "response.output_item.done",
            output_index = outputIndex,
            sequence_number = sequenceNumber,
            item
        });
        return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString(json), ModelReaderWriterOptions.Json)!;
    }

    private static StreamingResponseUpdate TerminalResponse(int sequenceNumber, bool incomplete, string? incompleteReason)
    {
        var response = new Dictionary<string, object?>
        {
            ["id"] = "resp-persistent",
            ["object"] = "response",
            ["created_at"] = 0,
            ["status"] = incomplete ? "incomplete" : "completed",
            ["model"] = "gpt-6.3-astra",
            ["output"] = Array.Empty<object>()
        };
        if (incompleteReason is not null)
            response["incomplete_details"] = new { reason = incompleteReason };
        var json = JsonSerializer.Serialize(new
        {
            type = incomplete ? "response.incomplete" : "response.completed",
            sequence_number = sequenceNumber,
            response
        });
        return ModelReaderWriter.Read<StreamingResponseUpdate>(BinaryData.FromString(json), ModelReaderWriterOptions.Json)!;
    }

    private sealed class ScriptedResponsesTransport(params StreamingResponseUpdate[] updates) : IResponsesToolSearchTransport
    {
        public async IAsyncEnumerable<StreamingResponseUpdate> CreateResponseStreamingAsync(
            CreateResponseOptions options,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.Yield();
            foreach (var update in updates)
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return update;
            }
        }
    }

    private sealed class EmptyChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
