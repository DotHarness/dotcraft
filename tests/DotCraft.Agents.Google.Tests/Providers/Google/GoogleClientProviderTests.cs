using System.Net;
using System.Text;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleClientProviderTests
{
    [Fact]
    public async Task CreateChatClient_StreamsAgainstInteractionsEndpointWithApiKeyHeader()
    {
        HttpRequestMessage? capturedRequest = null;
        string? capturedBody = null;
        var sseBody = string.Join("\n\n",
            """data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Hello from Gemini!"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"v1_ok","status":"completed","usage":{"total_input_tokens":10,"total_output_tokens":5,"total_tokens":15}}}""",
            "");

        var transport = new StubHttpTransport(async (request, ct) =>
        {
            capturedRequest = request;
            capturedBody = await request.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(sseBody, Encoding.UTF8, "text/event-stream")
            };
        });

        var provider = new GoogleClientProvider(transport);
        var runtime = new EffectiveModelRuntime(
            ProviderId: "google",
            Model: "gemini-4-hydrogen",
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-google-key",
            EndPoint: "https://generativelanguage.googleapis.com",
            NetworkTimeoutSeconds: 30,
            MaxOutputTokens: null,
            Capabilities: ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions));

        using var client = provider.CreateChatClient(runtime);
        var response = await client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Hi")]).ToAgentResponseAsync();

        Assert.NotNull(capturedRequest);
        Assert.Equal("https://generativelanguage.googleapis.com/v1/interactions", capturedRequest!.RequestUri!.AbsoluteUri);
        Assert.Equal("test-google-key", Assert.Single(capturedRequest.Headers.GetValues("x-goog-api-key")));
        Assert.Equal("2026-05-20", Assert.Single(capturedRequest.Headers.GetValues("Api-Revision")));
        Assert.Null(capturedRequest.Headers.Authorization);
        Assert.Contains("\"store\":false", capturedBody);
        Assert.Equal("Hello from Gemini!", response.Text);
    }

    [Fact]
    public async Task FetchModelsAsync_StripsModelsPrefixAndFiltersNonTextModels()
    {
        const string modelsJson = """
            {
              "models": [
                {
                  "name": "models/gemini-4-hydrogen",
                  "displayName": "Gemini 4 Hydrogen",
                  "inputTokenLimit": 1048576,
                  "outputTokenLimit": 65536,
                  "supportedGenerationMethods": ["generateContent"]
                },
                {
                  "name": "models/gemini-embedding-2",
                  "displayName": "Gemini Embedding 2",
                  "supportedGenerationMethods": ["embedContent"]
                }
              ]
            }
            """;

        var transport = new StubHttpTransport((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(modelsJson, Encoding.UTF8, "application/json")
        }));

        IModelCatalogProvider provider = new GoogleClientProvider(transport);
        var runtime = new EffectiveModelRuntime(
            ProviderId: "google",
            Model: string.Empty,
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-google-key",
            EndPoint: "https://generativelanguage.googleapis.com/v1beta",
            NetworkTimeoutSeconds: 30,
            MaxOutputTokens: null,
            Capabilities: ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions));

        var result = await provider.FetchModelsAsync(runtime, CancellationToken.None);

        Assert.True(result.Success);
        var model = Assert.Single(result.Models);
        Assert.Equal("gemini-4-hydrogen", model.Id);
        Assert.Equal(1_048_576, model.ContextWindow);
        Assert.Equal(65_536, model.MaxOutputTokens);
    }

    [Fact]
    public void GoogleHttpUsageObserver_ExtractsStreamingUsageTotals()
    {
        var observer = GoogleHttpUsageObserver.Create(eventStream: true);
        var sse = "data: {\"event_type\":\"interaction.completed\",\"interaction\":{\"usage\":{\"total_input_tokens\":100,\"total_cached_tokens\":25,\"total_output_tokens\":20,\"total_thought_tokens\":30}}}\n\n";
        observer.Append(Encoding.UTF8.GetBytes(sse));
        observer.Complete();

        Assert.NotNull(observer.Usage);
        Assert.Equal(100, observer.Usage!.InputTokens);
        Assert.Equal(25, observer.Usage.CachedInputTokens);
        Assert.Equal(50, observer.Usage.OutputTokens);
        Assert.Equal(30, observer.Usage.ReasoningTokens);
    }

    [Fact]
    public async Task CreateChatClient_RecordsProviderResponseAndErrorDiagnostics()
    {
        var diagnostics = new RecordingDiagnostics();
        var identity = new ProviderConversationIdentity(
            CurrentThreadId: "thread_diag",
            RootThreadId: "thread_diag",
            ParentThreadId: null,
            ForkedFromThreadId: null,
            TurnId: "turn_001",
            ContextWindowId: "ctx_1",
            RequestKind: ProviderRequestKind.Turn,
            TurnStartedAtUnixMs: 0,
            ThreadSource: "user",
            SubagentKind: null);
        var sseBody = string.Join("\n\n",
            """data: {"event_type":"interaction.created","interaction":{"id":"","status":"in_progress"}}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Hello"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"","status":"completed","usage":{"total_input_tokens":10,"total_output_tokens":5}}}""",
            "");

        var call = 0;
        var transport = new StubHttpTransport((_, _) =>
        {
            call++;
            if (call == 1)
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(sseBody, Encoding.UTF8, "text/event-stream")
                });
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.TooManyRequests)
            {
                Content = new StringContent("""{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Too many requests"}}""", Encoding.UTF8, "application/json")
            });
        });

        var provider = new GoogleClientProvider(transport);
        var runtime = new EffectiveModelRuntime(
            ProviderId: "google",
            Model: "gemini-4-hydrogen",
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-google-key",
            EndPoint: "https://generativelanguage.googleapis.com",
            NetworkTimeoutSeconds: 30,
            MaxOutputTokens: null,
            Capabilities: ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions));

        using var client = provider.CreateChatClient(runtime);
        using var reqScope = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, Diagnostics: diagnostics));
        using var idxScope = PromptCacheRequestShapeTraceScope.UseRequestIndex(3);

        var response = await client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Hi")]).ToAgentResponseAsync();
        Assert.Null(response.ResponseId);

        var respDiag = Assert.Single(diagnostics.Items, d => d.Name == "provider.response");
        Assert.Equal("thread_diag", respDiag.Properties["sessionKey"]);
        Assert.Equal(ModelProviderProtocols.GoogleInteractions, respDiag.Properties["providerProtocol"]);
        Assert.Equal("interaction.completed", respDiag.Properties["eventType"]);
        Assert.Null(respDiag.Properties["responseId"]);
        Assert.Equal("gemini-4-hydrogen", respDiag.Properties["modelId"]);
        Assert.Equal("completed", respDiag.Properties["status"]);
        Assert.Equal(true, respDiag.Properties["usagePresent"]);
        Assert.Equal(3, respDiag.Properties["requestIndex"]);
        Assert.Equal(5, respDiag.Properties["outputTextLength"]);
        Assert.Equal(["model_output"], (string[])respDiag.Properties["outputTypes"]!);

        await Assert.ThrowsAsync<GoogleInteractionsApiException>(async () =>
        {
            await foreach (var _ in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "Hi")]))
            {
            }
        });

        var errDiag = Assert.Single(diagnostics.Items, d => d.Name == "provider.error");
        Assert.Equal("thread_diag", errDiag.Properties["sessionKey"]);
        Assert.Equal("RESOURCE_EXHAUSTED", errDiag.Properties["errorCode"]);
        Assert.Equal("HttpErrorResponse", errDiag.Properties["contentType"]);
        Assert.Equal(3, errDiag.Properties["requestIndex"]);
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
