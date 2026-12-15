using System.Net;
using System.Text;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleInteractionsContinuationTests
{
    [Fact]
    public async Task Streaming_AutomaticallyContinuesRequiresContinuationHopsAndMergesUsage()
    {
        var capturedBodies = new List<string>();
        var hop1 = string.Join("\n\n",
            """data: {"event_type":"interaction.created","interaction":{"id":"hop1","status":"in_progress"}}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"thought"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_summary","content":{"type":"text","text":"Think 1."}}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_signature","signature":"sig_1"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"step.start","index":1,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":1,"delta":{"type":"text","text":"First "}}""",
            """data: {"event_type":"step.stop","index":1}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"hop1","status":"requires_continuation","continuation_token":"tok_1","usage":{"total_input_tokens":100,"total_cached_tokens":20,"total_output_tokens":10,"total_thought_tokens":5,"total_tokens":115}}}""",
            "");
        var hop2 = string.Join("\n\n",
            """data: {"event_type":"interaction.created","interaction":{"id":"hop2","status":"in_progress"}}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"thought"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_summary","content":{"type":"text","text":"Think 2."}}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_signature","signature":"sig_2"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"step.start","index":1,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":1,"delta":{"type":"text","text":"second."}}""",
            """data: {"event_type":"step.stop","index":1}""",
            """data: {"event_type":"step.start","index":2,"step":{"type":"function_call","id":"fc_2","name":"lookup","arguments":{"k":"v"}}}""",
            """data: {"event_type":"step.stop","index":2}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"hop2","status":"requires_action","usage":{"total_input_tokens":120,"total_cached_tokens":90,"total_output_tokens":20,"total_thought_tokens":15,"total_tokens":155}}}""",
            "");

        var call = 0;
        var client = CreateClient(async (request, ct) =>
        {
            capturedBodies.Add(await request.Content!.ReadAsStringAsync(ct));
            var sse = call++ == 0 ? hop1 : hop2;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(sse, Encoding.UTF8, "text/event-stream")
            };
        });

        using (client)
        {
            var updates = new List<ChatResponseUpdate>();
            await foreach (var update in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Long task")]))
                updates.Add(update);

            Assert.Single(updates, u => u.FinishReason.HasValue);
            var usageContent = Assert.Single(updates.SelectMany(u => u.Contents).OfType<UsageContent>());
            Assert.True(ProviderContextUsage.IsAttached(usageContent));
            Assert.Null(ProviderContextUsage.TryGet(usageContent));

            var response = updates.ToAgentResponse();
            Assert.Equal("hop2", response.ResponseId);
            Assert.Equal(ChatFinishReason.ToolCalls, response.FinishReason);
            Assert.Equal("First second.", response.Text);

            var reasonings = response.Messages.Single().Contents.OfType<TextReasoningContent>().ToList();
            Assert.Equal(2, reasonings.Count);
            Assert.Equal("sig_1", reasonings[0].ProtectedData);
            Assert.Equal("sig_2", reasonings[1].ProtectedData);

            var toolCall = Assert.Single(response.Messages.Single().Contents.OfType<FunctionCallContent>());
            Assert.Equal("fc_2", toolCall.CallId);

            Assert.NotNull(response.Usage);
            Assert.Equal(220, response.Usage!.InputTokenCount);
            Assert.Equal(110, response.Usage.CachedInputTokenCount);
            Assert.Equal(50, response.Usage.OutputTokenCount);
            Assert.Equal(20, response.Usage.ReasoningTokenCount);
            Assert.Equal(270, response.Usage.TotalTokenCount);
        }

        Assert.Equal(2, capturedBodies.Count);
        using var req1 = JsonDocument.Parse(capturedBodies[0]);
        using var req2 = JsonDocument.Parse(capturedBodies[1]);
        Assert.False(req1.RootElement.TryGetProperty("continuation_token", out _));
        Assert.Equal("tok_1", req2.RootElement.GetProperty("continuation_token").GetString());
        Assert.False(req2.RootElement.GetProperty("store").GetBoolean());
        Assert.True(req2.RootElement.TryGetProperty("input", out _));
    }

    [Fact]
    public async Task Unary_AutomaticallyContinuesRequiresContinuationHopsAndMergesUsage()
    {
        var capturedBodies = new List<string>();
        var hop1 = """{"id":"","model":"models/gemini-4-neon","status":"requires_continuation","continuation_token":"u_tok_1","steps":[{"type":"model_output","content":[{"type":"text","text":"Part A "}]}],"usage":{"total_input_tokens":50,"total_output_tokens":10,"total_thought_tokens":5,"total_tokens":65}}""";
        var hop2 = """{"id":"","model":"models/gemini-4-neon","status":"completed","steps":[{"type":"model_output","content":[{"type":"text","text":"Part B"}]}],"usage":{"total_input_tokens":60,"total_cached_tokens":45,"total_output_tokens":15,"total_thought_tokens":10,"total_tokens":85}}""";

        var call = 0;
        using var client = CreateClient(async (request, ct) =>
        {
            capturedBodies.Add(await request.Content!.ReadAsStringAsync(ct));
            var json = call++ == 0 ? hop1 : hop2;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            };
        });

        var response = await client.GetResponseAsync([new ChatMessage(ChatRole.User, "Write long output")]);

        Assert.Equal(2, capturedBodies.Count);
        Assert.Contains("\"continuation_token\":\"u_tok_1\"", capturedBodies[1]);
        Assert.Null(response.ResponseId);
        Assert.Equal("gemini-4-neon", response.ModelId);
        Assert.Equal(ChatFinishReason.Stop, response.FinishReason);
        Assert.Equal("Part A Part B", response.Text);
        Assert.NotNull(response.Usage);
        Assert.Equal(110, response.Usage!.InputTokenCount);
        Assert.Equal(45, response.Usage.CachedInputTokenCount);
        Assert.Equal(40, response.Usage.OutputTokenCount);
        Assert.Equal(15, response.Usage.ReasoningTokenCount);
    }

    [Fact]
    public async Task Streaming_ThrowsInsteadOfLoopingWhenContinuationTokenDoesNotAdvance()
    {
        var sameTokenHop = string.Join("\n\n",
            """data: {"event_type":"interaction.completed","interaction":{"id":"hop","status":"requires_continuation","continuation_token":"stuck_tok"}}""",
            "");

        var calls = 0;
        using var client = CreateClient((_, _) =>
        {
            calls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(sameTokenHop, Encoding.UTF8, "text/event-stream")
            });
        });

        var ex = await Assert.ThrowsAsync<GoogleInteractionsApiException>(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Loop check")]))
            {
            }
        });

        Assert.Equal(2, calls);
        Assert.Equal("requires_continuation", ex.ProviderErrorCode);
    }

    [Fact]
    public async Task Streaming_ResumesFromStatusUpdateCheckpointOnlyWhenNoContentWasYieldedSinceCheckpoint()
    {
        var capturedBodies = new List<string>();
        var disconnectedWithCheckpoint = string.Join("\n\n",
            """data: {"event_type":"interaction.status_update","interaction_id":"h1","status":"in_progress","continuation_token":"ckpt_1"}""",
            "");
        var completedHop = string.Join("\n\n",
            """data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Recovered"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"h2","status":"completed"}}""",
            "");

        var call = 0;
        using (var client = CreateClient(async (request, ct) =>
        {
            capturedBodies.Add(await request.Content!.ReadAsStringAsync(ct));
            var sse = call++ == 0 ? disconnectedWithCheckpoint : completedHop;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(sse, Encoding.UTF8, "text/event-stream")
            };
        }))
        {
            var response = await client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Resume")]).ToAgentResponseAsync();
            Assert.Equal("Recovered", response.Text);
            Assert.Equal(2, capturedBodies.Count);
            Assert.Contains("\"continuation_token\":\"ckpt_1\"", capturedBodies[1]);
        }

        var disconnectedAfterContent = string.Join("\n\n",
            """data: {"event_type":"interaction.status_update","interaction_id":"h1","status":"in_progress","continuation_token":"ckpt_2"}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Partial"}}""",
            """data: {"event_type":"interaction.status_update","interaction_id":"h1","status":"in_progress","continuation_token":"ckpt_2"}""",
            "");

        var secondCalls = 0;
        using var client2 = CreateClient((_, _) =>
        {
            secondCalls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(disconnectedAfterContent, Encoding.UTF8, "text/event-stream")
            });
        });

        await Assert.ThrowsAsync<IOException>(async () =>
        {
            await foreach (var _ in client2.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "No duplicate")]))
            {
            }
        });
        Assert.Equal(1, secondCalls);
    }

    [Fact]
    public async Task Unary_RejectsTerminalFailureStatusAndRecordsProviderError()
    {
        var failureBody = """{"id":"i_budget","model":"models/gemini-4-neon","status":"budget_exceeded"}""";
        using var client = CreateClient((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(failureBody, Encoding.UTF8, "application/json")
        }));

        var diagnostics = new RecordingDiagnostics();
        var identity = new ProviderConversationIdentity(
            CurrentThreadId: "thread_1",
            RootThreadId: "thread_1",
            ParentThreadId: null,
            ForkedFromThreadId: null,
            TurnId: "turn_1",
            ContextWindowId: "ctx_1",
            RequestKind: ProviderRequestKind.Turn,
            TurnStartedAtUnixMs: 0,
            ThreadSource: "user",
            SubagentKind: null);
        using var _ = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, Diagnostics: diagnostics));

        var ex = await Assert.ThrowsAsync<GoogleInteractionsApiException>(() =>
            client.GetResponseAsync([new ChatMessage(ChatRole.User, "Run")]));

        Assert.Equal("budget_exceeded", ex.ProviderErrorCode);
        var error = Assert.Single(diagnostics.Items, d => d.Name == "provider.error");
        Assert.Equal("budget_exceeded", error.Properties["errorCode"]);
        Assert.Equal("InteractionTerminalStatus", error.Properties["contentType"]);
    }

    private static IChatClient CreateClient(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
    {
        var provider = new GoogleClientProvider(new StubHttpTransport(handler));
        var runtime = new EffectiveModelRuntime(
            ProviderId: "google",
            Model: "gemini-4-neon",
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-google-key",
            EndPoint: "https://generativelanguage.googleapis.com",
            NetworkTimeoutSeconds: 30,
            MaxOutputTokens: null,
            Capabilities: ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions));
        return provider.CreateChatClient(runtime);
    }

    private sealed class RecordingDiagnostics : IModelRuntimeDiagnostics
    {
        public List<ModelRuntimeDiagnostic> Items { get; } = [];
        public void Record(ModelRuntimeDiagnostic diagnostic) => Items.Add(diagnostic);
    }

    private sealed class StubHttpTransport(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
        : IProviderHttpTransport
    {
        public HttpClient CreateClient(string providerId, Uri providerEndpoint) =>
            new(new DelegateHandler(handler));

        private sealed class DelegateHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
            : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
                handler(request, cancellationToken);
        }
    }
}
