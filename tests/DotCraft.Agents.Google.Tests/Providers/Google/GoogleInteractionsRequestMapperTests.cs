using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleInteractionsRequestMapperTests
{
    private static EffectiveModelRuntime CreateRuntime(string model = "gemini-4-hydrogen", int? maxOutputTokens = null) =>
        new(
            ProviderId: "google",
            Model: model,
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-key",
            EndPoint: ModelProviderDefaults.DefaultGoogleEndpoint,
            NetworkTimeoutSeconds: 60,
            MaxOutputTokens: maxOutputTokens,
            Capabilities: ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions));

    [Fact]
    public void BuildRequest_SerializesStatelessStepsThoughtsToolCallsAndResults()
    {
        var runtime = CreateRuntime("models/gemini-4-neon");
        var auth = new ApiKeyGoogleInteractionsAuthStrategy("test-key", isRemote: false);
        var messages = new List<ChatMessage>
        {
            new(ChatRole.System, "System rule."),
            new(ChatRole.User,
            [
                new TextContent("Inspect this image"),
                new DataContent(new byte[] { 1, 2, 3 }, "image/png")
            ]),
            new(ChatRole.Assistant,
            [
                new TextReasoningContent("Checking weather") { ProtectedData = "sig_abc123" },
                new FunctionCallContent("call_1", "get_weather", new Dictionary<string, object?> { ["city"] = "Tokyo" })
            ]),
            new(ChatRole.Tool,
            [
                new FunctionResultContent("call_1", "{\"temp\":22}")
            ]),
            new(ChatRole.Assistant, "It is 22C in Tokyo.")
        };

        var options = new ChatOptions
        {
            Instructions = "Top instruction.",
            ToolMode = ChatToolMode.RequireAny,
            Tools = [AIFunctionFactory.Create((string city) => city, "get_weather", "Get weather")],
            Reasoning = new ReasoningOptions { Effort = ReasoningEffort.ExtraHigh, Output = ReasoningOutput.Summary }
        };

        var payload = GoogleInteractionsRequestMapper.BuildRequest("models/gemini-4-neon", messages, options, runtime, auth, stream: true);

        Assert.Equal("gemini-4-neon", payload["model"]?.GetValue<string>());
        Assert.False(payload["store"]!.GetValue<bool>());
        Assert.True(payload["stream"]!.GetValue<bool>());
        Assert.Equal("Top instruction.\n\nSystem rule.", payload["system_instruction"]?.GetValue<string>());

        var genConfig = payload["generation_config"]!.AsObject();
        Assert.Equal("xhigh", genConfig["thinking_level"]?.GetValue<string>());
        Assert.Equal("auto", genConfig["thinking_summaries"]?.GetValue<string>());
        Assert.Equal("any", genConfig["tool_choice"]?.GetValue<string>());
        Assert.Equal(ModelProviderDefaults.DefaultGoogleMaxOutputTokens, genConfig["max_output_tokens"]?.GetValue<int>());

        var steps = payload["input"]!.AsArray();
        Assert.Equal(5, steps.Count);
        Assert.Equal("user_input", steps[0]!["type"]?.GetValue<string>());
        Assert.Equal("image", steps[0]!["content"]!.AsArray()[1]!["type"]?.GetValue<string>());
        Assert.Equal("thought", steps[1]!["type"]?.GetValue<string>());
        Assert.Equal("sig_abc123", steps[1]!["signature"]?.GetValue<string>());
        Assert.Equal("function_call", steps[2]!["type"]?.GetValue<string>());
        Assert.Equal("get_weather", steps[2]!["name"]?.GetValue<string>());
        Assert.Equal("function_result", steps[3]!["type"]?.GetValue<string>());
        Assert.Equal("call_1", steps[3]!["call_id"]?.GetValue<string>());
        Assert.Equal("get_weather", steps[3]!["name"]?.GetValue<string>());
        Assert.Equal("model_output", steps[4]!["type"]?.GetValue<string>());

        var tool = payload["tools"]!.AsArray()[0]!.AsObject();
        Assert.Equal("function", tool["type"]?.GetValue<string>());
        Assert.Equal("get_weather", tool["name"]?.GetValue<string>());
        Assert.False(tool["parameters"]!.AsObject().ContainsKey("$schema"));
    }

    [Fact]
    public void BuildRequest_InsertsSkipThoughtSignatureBeforeUnsignedToolCall()
    {
        var runtime = CreateRuntime("gemini-4-carbon");
        var auth = new ApiKeyGoogleInteractionsAuthStrategy("test-key", isRemote: false);
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "Run a check"),
            new(ChatRole.Assistant,
            [
                new FunctionCallContent("call_9", "run_check", new Dictionary<string, object?> { ["fast"] = true })
            ])
        };

        var payload = GoogleInteractionsRequestMapper.BuildRequest("gemini-4-carbon", messages, null, runtime, auth, stream: true);
        var steps = payload["input"]!.AsArray();

        Assert.Equal(3, steps.Count);
        Assert.Equal("thought", steps[1]!["type"]?.GetValue<string>());
        Assert.Equal(GoogleInteractionsRequestMapper.SkipThoughtSignatureSentinel, steps[1]!["signature"]?.GetValue<string>());
        Assert.Equal("function_call", steps[2]!["type"]?.GetValue<string>());
    }

    [Theory]
    [InlineData("gemini-4-neon", ProviderReasoningEffort.ExtraHigh, "xhigh")]
    [InlineData("gemini-4-carbon", ProviderReasoningEffort.ExtraHigh, "high")]
    [InlineData("gemini-helium", ProviderReasoningEffort.None, "minimal")]
    [InlineData("gemini-helium", ProviderReasoningEffort.ExtraHigh, "xhigh")]
    [InlineData("gemini-3.5-flash-lite", ProviderReasoningEffort.None, "minimal")]
    [InlineData("gemini-3.5-flash-lite", ProviderReasoningEffort.ExtraHigh, "high")]
    public void BuildRequest_ClampsThinkingLevelToModelCapabilities(string model, ProviderReasoningEffort effort, string expected)
    {
        var runtime = CreateRuntime(model);
        var auth = new ApiKeyGoogleInteractionsAuthStrategy("test-key", isRemote: false);
        var options = new ChatOptions();
        ProviderReasoningOptions.Apply(options, enabled: true, effort, ReasoningOutput.Summary);

        var payload = GoogleInteractionsRequestMapper.BuildRequest(
            model, [new ChatMessage(ChatRole.User, "Hi")], options, runtime, auth, stream: true);

        Assert.Equal(expected, payload["generation_config"]!["thinking_level"]?.GetValue<string>());
    }

    [Fact]
    public async Task BuildRequest_PreservesAudioToolResultThroughSanitizingMiddleware()
    {
        var audioBytes = new byte[] { 82, 73, 70, 70 };
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "Listen to the clip."),
            new(ChatRole.Assistant, [new FunctionCallContent("call-audio", "FetchClip")]),
            new(ChatRole.Tool,
            [
                new FunctionResultContent(
                    "call-audio",
                    (IList<AIContent>)[new DataContent(audioBytes, "audio/wav")])
            ])
        };

        List<ChatMessage>? captured = null;
        using var sanitizing = new ImageContentSanitizingChatClient(
            new CaptureClient(m => captured = m.ToList()),
            preserveAudioToolResults: true);
        await sanitizing.GetResponseAsync(messages);

        var runtime = CreateRuntime("models/gemini-4-neon");
        var auth = new ApiKeyGoogleInteractionsAuthStrategy("test-key", isRemote: false);
        var payload = GoogleInteractionsRequestMapper.BuildRequest(
            runtime.Model, captured!, options: null, runtime, auth, stream: true);

        var input = payload["input"]!.AsArray();
        var functionResult = input.Select(n => n!.AsObject()).Single(o => o["type"]?.GetValue<string>() == "function_result");
        var audioPart = Assert.Single(functionResult["result"]!.AsArray())!.AsObject();
        Assert.Equal("audio", audioPart["type"]?.GetValue<string>());
        Assert.Equal("audio/wav", audioPart["mime_type"]?.GetValue<string>());
        Assert.Equal(Convert.ToBase64String(audioBytes), audioPart["data"]?.GetValue<string>());
    }

    private sealed class CaptureClient(Action<IEnumerable<ChatMessage>> capture) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> chatMessages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            capture(chatMessages);
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> chatMessages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
