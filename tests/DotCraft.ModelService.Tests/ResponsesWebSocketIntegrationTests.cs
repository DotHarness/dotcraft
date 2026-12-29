using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using DotCraft.Tests.Agents;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DotCraft.ModelService.Tests;

public sealed class ResponsesWebSocketIntegrationTests : IAsyncLifetime, IModelServiceObserver
{
    private const string OAuthEndpoint = "https://chatgpt.com/backend-api/codex";
    private const string ApiEndpoint = "https://api.openai.com/v1";
    private const string LiteMarker = "ws_request_header_x_openai_internal_codex_responses_lite";
    private const string TurnState = "x-codex-turn-state";
    private static readonly ProviderConversationIdentity Child = new(
        "child", "root", "parent", null, "turn-1", "window", ProviderRequestKind.Turn, 1234, "appserver", "thread_spawn");

    private readonly string _directory = Directory.CreateTempSubdirectory("model-service-ws-").FullName;
    private readonly FakeResponsesWebSocketServer _upstream = new();
    private readonly OpenAIInstallationIdProvider _installation = new();
    private readonly HttpClient _tokenClient = new(new Handler(UnexpectedHttp));
    private readonly Channel<ModelServiceCall> _calls = Channel.CreateUnbounded<ModelServiceCall>();
    private Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> _httpUpstream = UnexpectedHttp;
    private OpenAIAuthManager _auth = null!;
    private WebApplication _app = null!;
    private WorkerHandler _worker = null!;
    private HttpClient _http = null!;
    private RemoteProviderTransport _first = null!;
    private RemoteProviderTransport _second = null!;

    public async Task InitializeAsync()
    {
        var store = new OpenAITokenStore(Path.Combine(_directory, "credentials"));
        store.Save(new AuthDotJson
        {
            Tokens = new OpenAITokenSet
            {
                AccessToken = "subscription-token", RefreshToken = "refresh", IdToken = "e30.e30.", AccountId = "acct-test"
            },
            LastRefresh = DateTimeOffset.UtcNow
        });
        _auth = new OpenAIAuthManager(store, _tokenClient);
        await File.WriteAllTextAsync(Path.Combine(_directory, "config.json"), $$"""
            {
              "Providers": {
                "subscription": { "Protocol": "openai-responses", "AuthMethod": "chatgptOAuth", "EndPoint": "{{OAuthEndpoint}}" },
                "public": { "Protocol": "openai-responses", "AuthMethod": "apiKey", "ApiKey": "public-key", "EndPoint": "{{ApiEndpoint}}" }
              }
            }
            """);
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton<IModelServiceAccess>(_ => new FileModelServiceAccess(_directory, _auth));
        builder.Services.AddSingleton<IModelServiceObserver>(this);
        builder.Services.AddSingleton<OpenAIResponsesWebSocketTransport>(_ => new OpenAIResponsesWebSocketTransport(_upstream));
        builder.Services.AddDotCraftModelService();
        builder.Services.AddHttpClient("DotCraft.ModelService.Upstream")
            .ConfigurePrimaryHttpMessageHandler(() => new Handler(_httpUpstream));
        _app = builder.Build();
        _app.MapDotCraftModelService();
        await _app.StartAsync();

        _worker = new WorkerHandler(_app.GetTestServer().CreateHandler());
        _http = new HttpClient(_worker);
        var grants = new ModelServiceClientStore(_directory);
        var endpoint = new Uri("http://localhost/model-service/");
        _first = new(new(endpoint, grants.Create("first", ["subscription", "public"]).Token), _http);
        _second = new(new(endpoint, grants.Create("second", ["subscription", "public"]).Token), _http);
    }

    public async Task DisposeAsync()
    {
        _first.Dispose();
        _second.Dispose();
        _http.Dispose();
        await _app.DisposeAsync();
        await _upstream.DisposeAsync();
        _tokenClient.Dispose();
        Directory.Delete(_directory, recursive: true);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OAuthSubagentMatchesDirectProviderHandshakeAndFrame(bool lite)
    {
        await using var direct = new FakeResponsesWebSocketServer();
        await StreamOAuthAsync(null, Child, lite, direct);
        await StreamOAuthAsync(_first, Child, lite);

        Assert.Equal("zstd", _worker.Encoding);
        var actualHeaders = Handshake(_upstream);
        Assert.Equal(Handshake(direct), actualHeaders);
        Assert.Equal("Bearer subscription-token", actualHeaders["authorization"]);
        Assert.Equal("acct-test", actualHeaders["chatgpt-account-id"]);
        Assert.Equal("collab_spawn", actualHeaders["x-openai-subagent"]);

        var expected = NormalizeFrame(Assert.Single(direct.Frames));
        var actual = NormalizeFrame(Assert.Single(_upstream.Frames));
        Assert.True(JsonNode.DeepEquals(expected, actual), $"Direct: {expected}\nProxied: {actual}");
        Assert.Equal(lite ? "true" : null, actual["client_metadata"]![LiteMarker]?.GetValue<string>());
        await AssertUsageAsync("subscription");
    }

    [Fact]
    public async Task LateMetadataIsReplayedOnlyForTheSameCallerAndTurn()
    {
        _upstream.Respond = async (connection, _) =>
        {
            var id = connection.Server.NextResponseId();
            await connection.SendAsync(FakeResponsesWebSocketServer.Created(id));
            await connection.SendAsync(FakeResponsesWebSocketServer.Delta("ok"));
            if (id == "resp_1")
                await connection.SendAsync(new JsonObject
                {
                    ["type"] = "response.metadata",
                    ["headers"] = new JsonObject { [TurnState] = "sticky" }
                });
            var item = FakeResponsesWebSocketServer.MessageItem(id);
            await connection.SendAsync(FakeResponsesWebSocketServer.ItemDone(item));
            await connection.SendAsync(FakeResponsesWebSocketServer.Completed(id, item));
        };

        // Fresh worker state on each request isolates the service's replay of late metadata.
        await StreamOAuthAsync(_first, Child);
        await StreamOAuthAsync(_second, Child);
        await StreamOAuthAsync(_first, Child);
        await StreamOAuthAsync(_first, Child with { TurnId = "turn-2" });

        Assert.Collection(_upstream.Connections,
            first => Assert.Collection(first.Frames,
                frame => Assert.False(frame["client_metadata"]!.AsObject().ContainsKey(TurnState)),
                frame => Assert.Equal("sticky", frame["client_metadata"]![TurnState]!.GetValue<string>()),
                frame =>
                {
                    Assert.Equal("turn-2", frame["client_metadata"]!["turn_id"]!.GetValue<string>());
                    Assert.False(frame["client_metadata"]!.AsObject().ContainsKey(TurnState));
                }),
            second => Assert.False(Assert.Single(second.Frames)["client_metadata"]!.AsObject().ContainsKey(TurnState)));
    }

    [Fact]
    public async Task EarlyMetadataStaysOnTheServiceRouteWhenCredentialsRotate()
    {
        _upstream.Respond = async (connection, frame) =>
        {
            if (_upstream.Frames.Count == 1)
                await connection.SendAsync(new JsonObject
                {
                    ["type"] = "response.metadata",
                    ["headers"] = new JsonObject { [TurnState] = "first-credential" }
                });
            await FakeResponsesWebSocketServer.RespondWithMessageAsync(connection, frame);
        };

        var workerState = new ProviderConversationState(Child);
        await StreamOAuthAsync(_first, Child, workerState: workerState);
        await StreamOAuthAsync(_first, Child, workerState: workerState);
        Assert.Equal("first-credential", _upstream.Frames[1]["client_metadata"]![TurnState]!.GetValue<string>());

        RotateAccessToken();
        await StreamOAuthAsync(_first, Child, workerState: workerState);

        Assert.Equal(2, _upstream.Handshakes.Count);
        Assert.Contains(_upstream.Handshakes[1], pair => pair.Key == "Authorization" && pair.Value == "Bearer rotated-token");
        Assert.False(_upstream.Frames[2]["client_metadata"]!.AsObject().ContainsKey(TurnState));
        Assert.Null(workerState.ContinuationState);
    }

    [Fact]
    public async Task OversizedChunkedRequestReachesHttpUpstreamIntact()
    {
        var body = new byte[32 * 1024 * 1024 + 1024];
        body.AsSpan().Fill((byte)'a');
        "{\"model\":\"gpt-test\",\"stream\":true,\"input\":[{\"role\":\"user\",\"content\":\""u8.CopyTo(body);
        ReadOnlySpan<byte> end = "\"}]}"u8;
        end.CopyTo(body.AsSpan(body.Length - end.Length));
        _httpUpstream = async (request, ct) =>
        {
            Assert.Null(request.Content!.Headers.ContentLength);
            var forwarded = await request.Content.ReadAsByteArrayAsync(ct);
            Assert.True(body.AsSpan().SequenceEqual(forwarded));
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };
        };

        using var context = ProviderRequestContextScope.Push(new(Child));
        var client = _first.CreateClient("public", new Uri(ApiEndpoint));
        using var content = new ByteArrayContent(body);
        content.Headers.ContentLength = null;
        content.Headers.ContentType = new("application/json");
        using var response = await client.PostAsync(ApiEndpoint + "/responses", content);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Empty(_upstream.Handshakes);
    }

    [Fact]
    public async Task ApiKeyStreamsWithoutHttpFlagsOrSubscriptionMetadata()
    {
        await SendApiAsync(_first, User("one"));

        var headers = Handshake(_upstream);
        Assert.Equal("Bearer public-key", headers["authorization"]);
        Assert.DoesNotContain("openai-beta", headers.Keys);
        Assert.DoesNotContain("chatgpt-account-id", headers.Keys);
        Assert.DoesNotContain(TurnState, headers.Keys);
        Assert.DoesNotContain("x-openai-subagent", headers.Keys);
        var frame = Assert.Single(_upstream.Frames);
        Assert.Equal("response.create", frame["type"]!.GetValue<string>());
        Assert.Equal("gpt-test", frame["model"]!.GetValue<string>());
        Assert.Equal("one", Assert.Single(frame["input"]!.AsArray())!["content"]!.GetValue<string>());
        Assert.False(frame.ContainsKey("stream"));
        Assert.False(frame.ContainsKey("background"));
        Assert.False(frame.ContainsKey("stream_options"));
        Assert.False(frame.ContainsKey("client_metadata"));
        await AssertUsageAsync("public");
    }

    [Fact]
    public async Task ContinuationRequiresAnExactPrefixAndTheSameAuthenticatedCaller()
    {
        await SendApiAsync(_first, User("one"));
        var output = FakeResponsesWebSocketServer.MessageItem("resp_1");
        await SendApiAsync(_second, User("one"), output, User("two"));
        await SendApiAsync(_first, User("one"), output, User("two"));
        await SendApiAsync(_first, User("edited"), output, User("two"),
            FakeResponsesWebSocketServer.MessageItem("resp_3"), User("three"));

        Assert.Equal(2, _upstream.Connections.Count);
        var other = Assert.Single(_upstream.Connections[1].Frames);
        Assert.False(other.ContainsKey("previous_response_id"));
        Assert.Equal(3, other["input"]!.AsArray().Count);
        var frames = _upstream.Connections[0].Frames;
        Assert.Equal(3, frames.Count);
        Assert.Equal("resp_1", frames[1]["previous_response_id"]!.GetValue<string>());
        Assert.Equal("two", Assert.Single(frames[1]["input"]!.AsArray())!["content"]!.GetValue<string>());
        Assert.False(frames[2].ContainsKey("previous_response_id"));
        Assert.Equal(5, frames[2]["input"]!.AsArray().Count);
        Assert.Equal("edited", frames[2]["input"]![0]!["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task UnauthorizedHandshakeReplaysTheCompressedRequestWithRotatedCredentialsOnce()
    {
        _upstream.RejectHandshake = index =>
        {
            if (index != 0)
                return null;
            RotateAccessToken();
            return 401;
        };

        await StreamOAuthAsync(_first, Child);

        Assert.Collection(_upstream.Handshakes,
            first => Assert.Contains(first, pair => pair.Key == "Authorization" && pair.Value == "Bearer subscription-token"),
            second => Assert.Contains(second, pair => pair.Key == "Authorization" && pair.Value == "Bearer rotated-token"));
        var frame = Assert.Single(_upstream.Frames);
        Assert.NotEmpty(frame["input"]!.AsArray());
        Assert.Equal("turn-1", frame["client_metadata"]!["turn_id"]!.GetValue<string>());
        await AssertUsageAsync("subscription");
        Assert.False(_calls.Reader.TryRead(out _));
    }

    [Fact]
    public async Task RejectedUpgradeForwardsOriginalZstdBytesAndAccountsOnceWithoutDowngradingOtherCallers()
    {
        _upstream.RejectHandshake = index => index == 0 ? 426 : null;
        var posts = 0;
        _httpUpstream = async (request, cancellationToken) =>
        {
            posts++;
            Assert.Equal(OAuthEndpoint + "/responses", request.RequestUri!.AbsoluteUri);
            Assert.Equal("Bearer subscription-token", request.Headers.Authorization!.ToString());
            Assert.Equal("zstd", Assert.Single(request.Content!.Headers.ContentEncoding));
            Assert.Equal(_worker.Body, await request.Content.ReadAsByteArrayAsync(cancellationToken));
            var item = FakeResponsesWebSocketServer.MessageItem("resp_http");
            JsonObject[] events =
            [
                FakeResponsesWebSocketServer.Created("resp_http"),
                FakeResponsesWebSocketServer.Delta("ok"),
                FakeResponsesWebSocketServer.ItemDone(item),
                FakeResponsesWebSocketServer.Completed("resp_http", item)
            ];
            var sse = string.Concat(events.Select(e => $"data: {e.ToJsonString()}\n\n"));
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(sse, Encoding.UTF8, "text/event-stream")
            };
        };

        await StreamOAuthAsync(_first, Child);
        var first = await AssertUsageAsync("subscription");
        Assert.Single(_upstream.Handshakes);
        Assert.Empty(_upstream.Frames);

        await StreamOAuthAsync(_second, Child);
        var second = await AssertUsageAsync("subscription");
        Assert.NotEqual(first.Caller.Id, second.Caller.Id);
        Assert.False(_calls.Reader.TryRead(out _));
        Assert.Equal(1, posts);
        Assert.Equal(2, _upstream.Handshakes.Count);
        Assert.Single(_upstream.Frames);
    }

    private void RotateAccessToken()
    {
        var store = new OpenAITokenStore(Path.Combine(_directory, "credentials"));
        var auth = store.Load()!;
        auth.Tokens!.AccessToken = "rotated-token";
        store.Save(auth);
    }

    private async Task StreamOAuthAsync(RemoteProviderTransport? remote, ProviderConversationIdentity identity,
        bool lite = true, FakeResponsesWebSocketServer? direct = null, ProviderConversationState? workerState = null)
    {
        Assert.True(ChatGptResponsesWebSocketHandler.IsEnabledByEnvironment(),
            "Unset DOTCRAFT_CHATGPT_OAUTH_TRANSPORT=http before running WebSocket tests.");
        // Keep a direct socket failure in the retry layer instead of falling through to SDK HTTP.
        using var attempt = direct is null ? null : ModelStreamAttemptRuntimeScope.Begin(1);
        await using var provider = new OpenAIClientProvider(
            direct is null ? null : _auth, _installation, chatGptHttpMessageHandler: null,
            httpTransport: remote, chatGptWebSocketConnector: direct);
        var runtime = new EffectiveModelRuntime("subscription", "gpt-test", ModelProviderProtocols.OpenAIResponses,
            "ChatGPT", "", "https://chatgpt.invalid/backend-api/codex", 5, 1000,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
            AuthMethod: ModelProviderAuthMethods.ChatGptOAuth, AccountId: "acct-test",
            UseResponsesLite: lite, IsRemote: remote is not null);
        using var pipeline = ProviderPipelineOptionsScope.Push(new(runtime, null, null, false, "standard", true, "5m"));
        using var context = ProviderRequestContextScope.Push(new(
            identity, ConversationState: workerState ?? new ProviderConversationState(identity)));
        using var client = provider.CreateChatClient(runtime);
        var options = new ChatOptions { Tools = [AIFunctionFactory.Create((string value) => value, "lookup")] };
        ChatMessage[] messages =
        [
            new(ChatRole.System, "Look up the requested value."),
            new(ChatRole.User, "Find the first value."),
            new(ChatRole.Assistant, "It is 42."),
            new(ChatRole.User, "And the second?")
        ];
        var text = new StringBuilder();
        await foreach (var update in client.GetStreamingResponseAsync(messages, options))
            text.Append(update.Text);
        Assert.Equal("ok", text.ToString());
    }

    private static JsonObject User(string content) => new() { ["type"] = "message", ["role"] = "user", ["content"] = content };

    private static async Task SendApiAsync(RemoteProviderTransport remote, params JsonObject[] input)
    {
        using var context = ProviderRequestContextScope.Push(new(Child));
        var client = remote.CreateClient("public", new Uri(ApiEndpoint));
        using var request = new HttpRequestMessage(HttpMethod.Post, ApiEndpoint + "/responses")
        {
            Content = JsonContent.Create(new
            {
                model = "gpt-test", input, stream = true, background = false, store = false,
                stream_options = new { include_obfuscation = false },
                client_metadata = new { turn_id = "turn-1" }
            })
        };
        request.Headers.TryAddWithoutValidation(TurnState, "subscription-only");
        request.Headers.TryAddWithoutValidation("x-openai-subagent", "collab_spawn");
        using var response = await client.SendAsync(request);
        response.EnsureSuccessStatusCode();
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType!.MediaType);
        var sse = await response.Content.ReadAsStringAsync();
        Assert.Contains("response.output_text.delta", sse);
        Assert.Contains("response.completed", sse);
    }

    private static Dictionary<string, string> Handshake(FakeResponsesWebSocketServer server) =>
        Assert.Single(server.Handshakes).ToDictionary(header => header.Key.ToLowerInvariant(), header => header.Value);

    private static JsonObject NormalizeFrame(JsonObject frame)
    {
        var result = frame.DeepClone().AsObject();
        var metadata = result["client_metadata"]!.AsObject();
        Assert.True(metadata.Remove("x-codex-ws-stream-request-start-ms"));
        return result;
    }

    ValueTask IModelServiceObserver.OnCompletedAsync(ModelServiceCall call, CancellationToken cancellationToken) =>
        _calls.Writer.WriteAsync(call, cancellationToken);

    private async Task<ModelServiceCall> AssertUsageAsync(string provider)
    {
        var call = await _calls.Reader.ReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(provider, call.ProviderId);
        Assert.True(call.Completed);
        Assert.Equal(200, call.StatusCode);
        Assert.Equal(new ProviderHttpUsage(1, 1), call.Usage);
        return call;
    }

    private static Task<HttpResponseMessage> UnexpectedHttp(HttpRequestMessage request, CancellationToken cancellationToken) =>
        throw new InvalidOperationException($"Unexpected HTTP request: {request.RequestUri}");

    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            send(request, cancellationToken);
    }

    private sealed class WorkerHandler(HttpMessageHandler inner) : DelegatingHandler(inner)
    {
        public string? Encoding { get; private set; }
        public byte[]? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Encoding = request.Content!.Headers.ContentEncoding.SingleOrDefault();
            if (Encoding == "zstd")
                Body = await request.Content.ReadAsByteArrayAsync(cancellationToken);
            return await base.SendAsync(request, cancellationToken);
        }
    }
}
