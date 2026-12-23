using System.Text.Json.Nodes;
using System.ClientModel;
using System.ClientModel.Primitives;
using System.Net.WebSockets;
using DotCraft.Agents;
using DotCraft.Tracing;
using OpenAI;
using Xunit;
using ZstdSharp;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Agents;

public sealed partial class ChatGptResponsesWebSocketHandlerTests
{
    [Fact]
    public async Task FailedSend_DoesNotReportASuccessfulFrame()
    {
        var diagnostics = new RecordingDiagnostics();
        using var context = ProviderRequestContextScope.Push(new ProviderRequestContext(Identity(), Diagnostics: diagnostics));
        _server.FailSend = true;

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("hi"))));

        Assert.Empty(_server.Frames);
        Assert.Single(_http.Requests);
        var failed = Assert.Single(diagnostics.Events).Properties;
        Assert.Equal("failed", failed["outcome"]);
        Assert.Equal(false, failed["connectionReused"]);
    }

    [Theory]
    [InlineData(true, "forced_http")]
    [InlineData(false, "non_streaming")]
    public async Task DirectHttp_IsNotAFallback(bool forceHttp, string reason)
    {
        const string variable = ChatGptResponsesWebSocketHandler.TransportEnvironmentVariable;
        var previous = Environment.GetEnvironmentVariable(variable);
        using var attempt = ModelStreamAttemptRuntimeScope.Begin(1);
        try
        {
            Environment.SetEnvironmentVariable(variable, forceHttp ? "http" : null);
            var body = Body(UserItem("hi"));
            body["stream"] = forceHttp;
            using var response = await _client.SendAsync(CreateRequest(body));

            Assert.Empty(_server.Handshakes);
            Assert.Single(_http.Requests);
            var transport = ModelStreamAttemptRuntimeScope.Current!.TransportInfo;
            Assert.Equal("http", transport.Transport);
            Assert.Equal(reason, transport.Reason);
            Assert.Null(transport.FallbackFrom);
        }
        finally
        {
            Environment.SetEnvironmentVariable(variable, previous);
        }
    }

    [Fact]
    public async Task MessageTooBig_OnlyTheFirstRequestSwitchesTransport()
    {
        var clock = new TestClock();
        await using var pool = new ChatGptResponsesWebSocketPool(clock);
        using var client = new HttpClient(new ChatGptResponsesWebSocketHandler(_http, pool, _server));
        _server.Respond = (connection, _) => connection.CloseAsync(WebSocketCloseStatus.MessageTooBig);

        async Task<ModelTransportInfo> SendAsync()
        {
            using var scope = ModelStreamAttemptRuntimeScope.Begin(1);
            using var response = await client.SendAsync(CreateRequest(Body(UserItem("hi"))));
            response.EnsureSuccessStatusCode();
            return ModelStreamAttemptRuntimeScope.Current!.TransportInfo;
        }

        var first = await SendAsync();
        Assert.Equal("http", first.Transport);
        Assert.Equal("websocket", first.FallbackFrom);
        Assert.Equal("message_too_large", first.Reason);
        var second = await SendAsync();
        Assert.Equal("http", second.Transport);
        Assert.Null(second.FallbackFrom);
        Assert.Equal("cooldown", second.Reason);
        Assert.Equal(2, _http.Requests.Count);
        Assert.Single(_server.Frames);

        clock.Now += ChatGptResponsesWebSocketPool.FallbackCooldown;
        _server.Respond = FakeResponsesWebSocketServer.RespondWithMessageAsync;
        var after = await SendAsync();
        Assert.Equal("websocket", after.Transport);
        Assert.Null(after.FallbackFrom);
        Assert.Equal(2, _server.Frames.Count);
        Assert.Equal(2, _http.Requests.Count);
    }

    [Fact]
    public async Task CancellationDuringRetryAfter_DoesNotReportAnHttpSend()
    {
        var transport = new ModelTransportInfo();
        using var context = ProviderRequestContextScope.Push(new ProviderRequestContext(Identity()) { TransportInfo = transport });
        _server.RejectHandshake = _ => 503;
        _server.HandshakeResponseHeaders = new Dictionary<string, string> { ["retry-after"] = "60" };
        using var cancellation = new CancellationTokenSource();
        var send = _client.SendAsync(CreateRequest(Body(UserItem("hi"))), cancellation.Token);
        await WaitUntilAsync(() => _pool.ActiveFallbackReason("root-1") == "cooldown");
        cancellation.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => send);
        Assert.Empty(_http.Requests);
        Assert.Equal("websocket", transport.Transport);
        Assert.Null(transport.FallbackFrom);
    }

    [Fact]
    public async Task Compaction_CapturesItsOwnFallbackWithoutBorrowingOuterAttempt()
    {
        var diagnostics = new RecordingDiagnostics();
        var identity = Identity() with { RequestKind = ProviderRequestKind.Compaction };
        using var context = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, Diagnostics: diagnostics));
        using var index = PromptCacheRequestShapeTraceScope.UseRequestIndex(3);
        using var scope = ModelStreamAttemptRuntimeScope.Begin(2);
        var outer = ModelStreamAttemptRuntimeScope.Current!;
        outer.UsesFallbackTransport = true;
        _server.RejectHandshake = _ => 503;
        _http.ResponseBody = "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"compaction\",\"encrypted_content\":\"YWJj\"}}\n\n"
            + "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"compact_1\",\"status\":\"completed\"}}\n\n";
        var options = new OpenAIClientOptions
        {
            Endpoint = new Uri("https://example.test"),
            Transport = new HttpClientPipelineTransport(_client)
        };
        options.AddPolicy(new OpenAIResponsesAttemptDiagnosticPipelinePolicy(), PipelinePosition.PerCall);
        var sdk = new OpenAIClient(new ApiKeyCredential("test-key"), options);
        var compact = new SdkChatGptResponsesCompactTransport(sdk.GetResponsesClient());

        await compact.CompactAsync(new ChatGptResponsesCompactRequest { Model = "gpt-test", Input = [] }, CancellationToken.None);

        Assert.Single(_server.Handshakes);
        Assert.Single(_http.Requests);
        Assert.Null(outer.TransportInfo.Transport);
        Assert.Null(outer.StatusCode);
        Assert.Null(outer.SwitchToFallbackTransport);
        var rejected = Assert.Single(diagnostics.Events, e => e.Name == "openai.responses.websocket");
        Assert.False(rejected.Properties.ContainsKey("attemptNumber"));
        Assert.False(rejected.Properties.ContainsKey("requestIndex"));
        var result = Assert.Single(diagnostics.Events, e => e.Name == "provider.compaction").Properties;
        Assert.Equal("http", result["transport"]);
        Assert.Equal("websocket", result["fallbackFrom"]);
        Assert.Equal("retries_exhausted", result["reason"]);
        Assert.Equal(503, result["handshakeStatus"]);
        Assert.Equal(200, result["statusCode"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CompressedRequest_IsPlainOnTheSocketAndEncodedOnHttpFallback(bool rejectUpgrade)
    {
        _server.RejectHandshake = _ => rejectUpgrade ? 426 : null;
        var http = new WireBodyHandler();
        using var client = new HttpClient(new ChatGptResponsesWebSocketHandler(http, _pool, _server));
        var pipeline = ClientPipeline.Create(
            new ClientPipelineOptions { Transport = new ChatGptResponsesPipelineTransport(client) },
            perCallPolicies: new PipelinePolicy[] { new OpenAIResponsesRequestCompressionPipelinePolicy() },
            perTryPolicies: default,
            beforeTransportPolicies: default);
        var body = Body(UserItem("hi"));
        using var message = pipeline.CreateMessage();
        message.Request.Method = "POST";
        message.Request.Uri = new Uri(Endpoint);
        message.Request.Content = BinaryContent.Create(BinaryData.FromString(body.ToJsonString()));

        await pipeline.SendAsync(message);

        if (!rejectUpgrade)
        {
            Assert.Null(http.Body);
            Assert.True(JsonNode.DeepEquals(body["input"], Assert.Single(_server.Frames)["input"]));
            return;
        }
        Assert.Equal("zstd", http.ContentEncoding);
        using var decompressor = new Decompressor();
        Assert.True(JsonNode.DeepEquals(body, JsonNode.Parse(decompressor.Unwrap(http.Body).ToArray())));
    }

    private sealed class WireBodyHandler : HttpMessageHandler
    {
        public byte[]? Body { get; private set; }
        public string? ContentEncoding { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Body = await request.Content!.ReadAsByteArrayAsync(cancellationToken);
            ContentEncoding = Assert.Single(request.Content.Headers.ContentEncoding);
            return new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent("") };
        }
    }

    private sealed class RecordingDiagnostics : IModelRuntimeDiagnostics
    {
        public List<ModelRuntimeDiagnostic> Events { get; } = [];
        public void Record(ModelRuntimeDiagnostic diagnostic) => Events.Add(diagnostic);
    }

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
