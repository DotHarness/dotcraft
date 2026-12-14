using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using OpenAI.Responses;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Agents;

[CollectionDefinition("ChatGPT transport environment", DisableParallelization = true)]
public sealed class ChatGptTransportEnvironment;

[Collection("ChatGPT transport environment")]
public sealed partial class ChatGptResponsesWebSocketHandlerTests : IAsyncLifetime
{
    private const string Endpoint = "https://chatgpt.test/backend-api/codex/responses";

    private readonly FakeResponsesWebSocketServer _server = new();
    private readonly RecordingHttpHandler _http = new();
    private readonly ChatGptResponsesWebSocketPool _pool = new();
    private HttpClient _client = null!;

    public Task InitializeAsync()
    {
        _client = new HttpClient(new ChatGptResponsesWebSocketHandler(_http, _pool, _server));
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _pool.DisposeAsync();
        await _server.DisposeAsync();
    }

    [Fact]
    public async Task StreamingRequest_UsesWebSocketHandshakeAndResponseCreateFrame()
    {
        var request = CreateRequest(Body(UserItem("hi")), turnState: "ts-1", lite: true);

        var updates = await SendAndReadAsync(request);

        Assert.IsType<StreamingResponseCompletedUpdate>(updates[^1]);
        Assert.Empty(_http.Requests);
        var handshake = Assert.Single(_server.Handshakes);
        Assert.Contains(handshake, header => header.Key == "OpenAI-Beta" && header.Value == "responses_websockets=2026-02-06");
        Assert.Contains(handshake, header => header.Key == "Authorization" && header.Value == "Bearer token-1");
        Assert.Contains(handshake, header => header.Key == OpenAIAuthConstants.SessionIdHeader && header.Value == "root-1");
        Assert.DoesNotContain(handshake, header => header.Key == OpenAIAuthConstants.TurnStateHeader);
        Assert.DoesNotContain(handshake, header => header.Key == OpenAIResponsesLiteHeadersPipelinePolicy.ResponsesLiteHeader);

        var frame = Assert.Single(_server.Frames);
        Assert.Equal(["type", "model", "stream", "input"], frame.Select(static p => p.Key).Take(4));
        Assert.Equal("response.create", frame["type"]!.GetValue<string>());
        Assert.False(frame.ContainsKey("previous_response_id"));
        var metadata = frame["client_metadata"]!.AsObject();
        Assert.Equal("ts-1", metadata[OpenAIAuthConstants.TurnStateHeader]!.GetValue<string>());
        Assert.Equal("true", metadata["ws_request_header_x_openai_internal_codex_responses_lite"]!.GetValue<string>());
        Assert.Equal("install-1", metadata[OpenAIAuthConstants.InstallationIdHeader]!.GetValue<string>());
        Assert.True(metadata.ContainsKey("x-codex-ws-stream-request-start-ms"));
    }

    [Fact]
    public async Task ExtendingRequest_ReusesSocketAndSendsOnlyNewItems()
    {
        await SendAndReadAsync(CreateRequest(Body(UserItem("one"))));
        var firstOutput = FakeResponsesWebSocketServer.MessageItem("resp_1");

        await SendAndReadAsync(CreateRequest(Body(UserItem("one"), firstOutput, UserItem("two"))));
        await SendAndReadAsync(CreateRequest(Body(
            [UserItem("one"), firstOutput, UserItem("two"), FakeResponsesWebSocketServer.MessageItem("resp_2"), UserItem("three")],
            tools: new JsonArray(new JsonObject { ["type"] = "function", ["name"] = "changed" }))));

        Assert.Single(_server.Handshakes);
        var frames = _server.Frames;
        Assert.Equal("resp_1", frames[1]["previous_response_id"]!.GetValue<string>());
        Assert.Equal("two", Assert.Single(frames[1]["input"]!.AsArray())!["content"]!.GetValue<string>());
        Assert.False(frames[2].ContainsKey("previous_response_id"));
        Assert.Equal(5, frames[2]["input"]!.AsArray().Count);
    }

    [Fact]
    public async Task ResponseMetadataEvent_CapturesTurnStateForTheConversation()
    {
        var state = new ProviderConversationState(Identity());
        using var scope = ProviderRequestContextScope.Push(new ProviderRequestContext(Identity(), ConversationState: state));
        _server.Respond = async (connection, frame) =>
        {
            await connection.SendAsync(new JsonObject
            {
                ["type"] = "response.metadata",
                ["headers"] = new JsonObject { [OpenAIAuthConstants.TurnStateHeader] = "sticky-1" }
            });
            await FakeResponsesWebSocketServer.RespondWithMessageAsync(connection, frame);
        };

        var updates = await SendAndReadAsync(CreateRequest(Body(UserItem("hi"))));

        Assert.Equal("sticky-1", state.ContinuationState);
        Assert.IsType<StreamingResponseCreatedUpdate>(updates[0]);
    }

    [Fact]
    public async Task UpgradeRequired_FallsBackToHttpForTheSession()
    {
        _server.RejectHandshake = _ => 426;
        var body = Body(UserItem("hi"));

        using var first = await _client.SendAsync(CreateRequest(body), HttpCompletionOption.ResponseHeadersRead);
        using var second = await _client.SendAsync(CreateRequest(body), HttpCompletionOption.ResponseHeadersRead);

        Assert.Single(_server.Handshakes);
        Assert.Equal(2, _http.Requests.Count);
        Assert.True(JsonNode.DeepEquals(body, JsonNode.Parse(_http.Requests[0].Body)));
    }

    [Fact]
    public async Task RateLimit_IsReturnedWithoutFallback()
    {
        using var attempt = ModelStreamAttemptRuntimeScope.Begin(1);
        _server.Respond = (connection, _) => connection.SendAsync(new JsonObject
        {
            ["type"] = "error",
            ["status"] = 429,
            ["error"] = new JsonObject { ["code"] = "rate_limit_exceeded", ["message"] = "slow down" },
            ["headers"] = new JsonObject { ["retry-after"] = "7" }
        });

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("hi"))), HttpCompletionOption.ResponseHeadersRead);

        Assert.Equal("websocket", ModelStreamAttemptRuntimeScope.Current!.TransportInfo.Transport);
        Assert.Null(ModelStreamAttemptRuntimeScope.Current.TransportInfo.FallbackFrom);
        Assert.Equal(HttpStatusCode.TooManyRequests, response.StatusCode);
        Assert.Empty(_http.Requests);
        Assert.Null(_pool.ActiveFallbackReason("root-1"));
        Assert.Equal("7", Assert.Single(response.Headers.GetValues("retry-after")));
        var error = JsonNode.Parse(await response.Content.ReadAsStringAsync())!["error"]!;
        Assert.Equal("rate_limit_exceeded", error["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task FailureWithoutStreamRetry_FallsBackToHttp()
    {
        _server.FailHandshake = _ => new WebSocketException("refused");
        using var pipeline = ProviderPipelineOptionsScope.Push(new ProviderPipelineOptions(
            Runtime(streamMaxRetries: 3), null, null, false, "standard", false, null));

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("compact"))), HttpCompletionOption.ResponseHeadersRead);

        Assert.Single(_http.Requests);
        Assert.Equal("cooldown", _pool.ActiveFallbackReason("root-1"));
    }

    [Fact]
    public async Task RepeatedBreaksAfterOutput_FallBackToHttpOnceRetriesAreSpent()
    {
        _server.Respond = async (connection, _) =>
        {
            await connection.SendAsync(FakeResponsesWebSocketServer.Created($"resp_{connection.Frames.Count}"));
            await connection.SendAsync(FakeResponsesWebSocketServer.Delta("partial"));
            await connection.CloseAsync(WebSocketCloseStatus.InternalServerError);
        };
        using var pipeline = ProviderPipelineOptionsScope.Push(new ProviderPipelineOptions(
            Runtime(streamMaxRetries: 1), null, null, false, "standard", false, null));
        using var attempt = ModelStreamAttemptRuntimeScope.Begin(1);

        await Assert.ThrowsAnyAsync<Exception>(() => SendAndReadAsync(CreateRequest(Body(UserItem("one")))));
        Assert.Null(_pool.ActiveFallbackReason("root-1"));

        await Assert.ThrowsAnyAsync<Exception>(() => SendAndReadAsync(CreateRequest(Body(UserItem("one")))));
        Assert.Equal("cooldown", _pool.ActiveFallbackReason("root-1"));
    }

    [Fact]
    public async Task ServerErrorWithoutStreamRetry_WaitsForRetryAfterBeforeHttp()
    {
        _server.Respond = (connection, _) => connection.SendAsync(new JsonObject
        {
            ["type"] = "error",
            ["status"] = 503,
            ["error"] = new JsonObject { ["type"] = "server_error", ["message"] = "busy" },
            ["headers"] = new JsonObject { ["retry-after"] = "0.3" }
        });
        var started = DateTimeOffset.UtcNow;

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("hi"))), HttpCompletionOption.ResponseHeadersRead);

        Assert.Single(_http.Requests);
        Assert.True(DateTimeOffset.UtcNow - started >= TimeSpan.FromMilliseconds(250));
        Assert.Equal("cooldown", _pool.ActiveFallbackReason("root-1"));
    }

    [Fact]
    public async Task UnauthorizedHandshake_ReturnsHttpStatusForOAuthRecovery()
    {
        using var attempt = ModelStreamAttemptRuntimeScope.Begin(1);
        _server.RejectHandshake = _ => 401;

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("hi"))), HttpCompletionOption.ResponseHeadersRead);

        var transport = ModelStreamAttemptRuntimeScope.Current!.TransportInfo;
        Assert.Equal("websocket", transport.Transport);
        Assert.Equal(401, transport.HandshakeStatus);
        Assert.Null(transport.FallbackFrom);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Empty(_http.Requests);
    }

    [Fact]
    public async Task PreviousResponseNotFound_ReconnectsWithFullInput()
    {
        await SendAndReadAsync(CreateRequest(Body(UserItem("one"))));
        var diagnostics = new RecordingDiagnostics();
        using var context = ProviderRequestContextScope.Push(new ProviderRequestContext(Identity(), Diagnostics: diagnostics));
        using var attempt = ModelStreamAttemptRuntimeScope.Begin(1);
        var rejectedOnce = false;
        _server.Respond = async (connection, frame) =>
        {
            if (!rejectedOnce && frame.ContainsKey("previous_response_id"))
            {
                rejectedOnce = true;
                await connection.SendAsync(new JsonObject
                {
                    ["type"] = "error",
                    ["error"] = new JsonObject { ["code"] = "previous_response_not_found", ["message"] = "missing" }
                });
                return;
            }

            await FakeResponsesWebSocketServer.RespondWithMessageAsync(connection, frame);
        };

        var updates = await SendAndReadAsync(CreateRequest(Body(
            UserItem("one"), FakeResponsesWebSocketServer.MessageItem("resp_1"), UserItem("two"))));

        Assert.IsType<StreamingResponseCompletedUpdate>(updates[^1]);
        Assert.Equal(2, _server.Handshakes.Count);
        Assert.Equal(2, diagnostics.Events.Count);
        var first = diagnostics.Events[0].Properties;
        Assert.Equal("thread-1", first["sessionKey"]);
        Assert.Equal("succeeded", first["outcome"]);
        Assert.Equal(true, first["connectionReused"]);
        Assert.Equal("incremental", first["continuation"]);
        Assert.True(Assert.IsType<long>(first["frameBytes"]) > 0);
        Assert.Equal(false, diagnostics.Events[1].Properties["connectionReused"]);
        Assert.Equal("full", diagnostics.Events[1].Properties["continuation"]);
        Assert.Equal("websocket", ModelStreamAttemptRuntimeScope.Current!.TransportInfo.Transport);
        Assert.Null(ModelStreamAttemptRuntimeScope.Current.TransportInfo.FallbackFrom);
        var retried = _server.Frames[^1];
        Assert.False(retried.ContainsKey("previous_response_id"));
        Assert.Equal(3, retried["input"]!.AsArray().Count);
    }

    [Fact]
    public async Task AbandonedResponse_IsInterruptedAndTheSocketIsReused()
    {
        var interrupted = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        _server.Respond = async (connection, frame) =>
        {
            switch (frame["type"]!.GetValue<string>())
            {
                case "response.create" when connection.Frames.Count == 1:
                    await connection.SendAsync(FakeResponsesWebSocketServer.Created("resp_slow"));
                    await connection.SendAsync(FakeResponsesWebSocketServer.Delta("partial"));
                    break;
                case "response.interrupt":
                    interrupted.TrySetResult(frame);
                    await connection.SendAsync(new JsonObject
                    {
                        ["type"] = "response.interrupt.accepted",
                        ["response_id"] = "resp_slow"
                    });
                    await connection.SendAsync(FakeResponsesWebSocketServer.Completed("resp_slow"));
                    break;
                default:
                    await FakeResponsesWebSocketServer.RespondWithMessageAsync(connection, frame);
                    break;
            }
        };

        using (var response = await _client.SendAsync(CreateRequest(Body(UserItem("one"))), HttpCompletionOption.ResponseHeadersRead))
        {
            var stream = await response.Content.ReadAsStreamAsync();
            await stream.ReadAsync(new byte[16]);
        }

        var interrupt = await interrupted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("discard_partial_items", interrupt["mode"]!.GetValue<string>());
        await WaitUntilAsync(() => _pool.IdleCount == 1);

        var updates = await SendAndReadAsync(CreateRequest(Body(UserItem("two"))));
        Assert.IsType<StreamingResponseCompletedUpdate>(updates[^1]);
        Assert.Single(_server.Handshakes);
        Assert.False(_server.Frames[^1].ContainsKey("previous_response_id"));
    }

    [Fact]
    public async Task AttemptOnFallbackTransport_UsesHttp()
    {
        using var scope = ModelStreamAttemptRuntimeScope.Begin(3);
        ModelStreamAttemptRuntimeScope.Current!.UsesFallbackTransport = true;

        using var response = await _client.SendAsync(CreateRequest(Body(UserItem("hi"))), HttpCompletionOption.ResponseHeadersRead);

        Assert.Empty(_server.Handshakes);
        Assert.Single(_http.Requests);
        var transport = ModelStreamAttemptRuntimeScope.Current!.TransportInfo;
        Assert.Equal("http", transport.Transport);
        Assert.Equal("websocket", transport.FallbackFrom);
        Assert.Equal("retries_exhausted", transport.Reason);
    }

    [Fact]
    public async Task FailureInRetryScope_LeavesTheSwitchToTheRetryLayer()
    {
        _server.FailHandshake = _ => new WebSocketException("refused");
        using var scope = ModelStreamAttemptRuntimeScope.Begin(1);
        var attempt = ModelStreamAttemptRuntimeScope.Current!;

        await Assert.ThrowsAsync<HttpRequestException>(() =>
            _client.SendAsync(CreateRequest(Body(UserItem("hi"))), HttpCompletionOption.ResponseHeadersRead));

        Assert.Empty(_http.Requests);
        Assert.Null(_pool.ActiveFallbackReason("root-1"));
        Assert.True(attempt.SwitchToFallbackTransport!());
        Assert.Equal("websocket", attempt.TransportInfo.Transport);
        Assert.Null(attempt.TransportInfo.FallbackFrom);
        Assert.Equal("cooldown", _pool.ActiveFallbackReason("root-1"));
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(5);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline)
                throw new TimeoutException("Condition was not met.");
            await Task.Delay(20);
        }
    }

    private async Task<List<StreamingResponseUpdate>> SendAndReadAsync(HttpRequestMessage request)
    {
        using var response = await _client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var stream = await response.Content.ReadAsStreamAsync();
        var updates = new List<StreamingResponseUpdate>();
        await foreach (var update in OpenAIResponsesLiteTransport.ReadStreamingResponseAsync(stream))
            updates.Add(update);
        return updates;
    }

    private static HttpRequestMessage CreateRequest(JsonObject body, string? turnState = null, bool lite = false)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, Endpoint)
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
        };
        request.Headers.TryAddWithoutValidation("Authorization", "Bearer token-1");
        request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.AccountIdHeader, "acct-1");
        request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.SessionIdHeader, "root-1");
        request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.ThreadIdHeader, "thread-1");
        request.Headers.TryAddWithoutValidation("Accept", "text/event-stream");
        if (turnState is not null)
            request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.TurnStateHeader, turnState);
        if (lite)
            request.Headers.TryAddWithoutValidation(OpenAIResponsesLiteHeadersPipelinePolicy.ResponsesLiteHeader, "true");
        return request;
    }

    private static JsonObject Body(params JsonObject[] input) => Body(input, tools: null);

    private static JsonObject Body(JsonObject[] input, JsonArray? tools)
    {
        var body = new JsonObject
        {
            ["model"] = "gpt-test",
            ["input"] = new JsonArray([.. input.Select(static item => (JsonNode)item.DeepClone())]),
            ["store"] = false,
            ["stream"] = true,
            ["client_metadata"] = new JsonObject { [OpenAIAuthConstants.InstallationIdHeader] = "install-1" }
        };
        if (tools is not null)
            body["tools"] = tools;
        return body;
    }

    private static JsonObject UserItem(string text) => new()
    {
        ["type"] = "message",
        ["role"] = "user",
        ["content"] = text
    };

    private static ProviderConversationIdentity Identity() => new(
        "thread-1", "root-1", null, null, "turn-1", "window-1", ProviderRequestKind.Turn, 1, "appserver", null);

    private static EffectiveModelRuntime Runtime(int streamMaxRetries) => new(
        ProviderId: "openai",
        Model: "gpt-test",
        Protocol: ModelProviderProtocols.OpenAIResponses,
        DisplayName: "OpenAI (ChatGPT)",
        ApiKey: string.Empty,
        EndPoint: "https://chatgpt.test/backend-api/codex",
        NetworkTimeoutSeconds: 5,
        MaxOutputTokens: null,
        ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
        AuthMethod: ModelProviderAuthMethods.ChatGptOAuth,
        StreamMaxRetries: streamMaxRetries);

    private sealed class RecordingHttpHandler : HttpMessageHandler
    {
        public string ResponseBody { get; set; } = string.Empty;

        public List<(HttpRequestMessage Request, string Body)> RequestsWithBodies { get; } = [];

        public List<(HttpRequestMessage Request, string Body)> Requests => RequestsWithBodies;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? string.Empty : await request.Content.ReadAsStringAsync(cancellationToken);
            RequestsWithBodies.Add((request, body));
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(ResponseBody, Encoding.UTF8, "text/event-stream")
            };
        }
    }
}
