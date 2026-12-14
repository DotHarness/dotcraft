using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class ChatGptResponsesWebSocketProviderTests : IAsyncLifetime
{
    private const string InstallationId = "11111111-1111-4111-8111-111111111111";

    private readonly FakeResponsesWebSocketServer _server = new();
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-ws-provider-" + Guid.NewGuid().ToString("N"));
    private OpenAIClientProvider _provider = null!;

    public Task InitializeAsync()
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, OpenAIInstallationIdProvider.InstallationIdFileName), InstallationId);
        _provider = new OpenAIClientProvider(
            new StaticAuthService(),
            new OpenAIInstallationIdProvider(_root),
            chatGptHttpMessageHandler: null,
            chatGptWebSocketConnector: _server);
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await ((IAsyncDisposable)_provider).DisposeAsync();
        await _server.DisposeAsync();
        Directory.Delete(_root, recursive: true);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OAuthStreaming_IsCarriedOverTheWebSocket(bool useResponsesLite)
    {
        var identity = new ProviderConversationIdentity(
            "thread-ws", "thread-ws", null, null, "turn-1", "window-1", ProviderRequestKind.Turn, 1, "appserver", null);
        var state = new ProviderConversationState(identity);
        using var scope = ProviderRequestContextScope.Push(new ProviderRequestContext(identity, ConversationState: state));
        using var client = _provider.GetOpenAIResponsesChatClient(Runtime(useResponsesLite));

        var text = new List<string>();
        await foreach (var update in client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hello")]))
            text.Add(update.Text);

        Assert.Equal("ok", string.Concat(text));
        var handshake = Assert.Single(_server.Handshakes);
        Assert.Contains(handshake, header => header.Key == "Authorization" && header.Value == "Bearer access-token");
        Assert.Contains(handshake, header => header.Key == OpenAIAuthConstants.AccountIdHeader && header.Value == "acct-ws");
        Assert.Contains(handshake, header => header.Key == OpenAIAuthConstants.OriginatorHeader);
        Assert.Contains(handshake, header => header.Key == OpenAIAuthConstants.ThreadIdHeader && header.Value == "thread-ws");
        Assert.DoesNotContain(handshake, header => header.Key == "Content-Encoding");

        var frame = Assert.Single(_server.Frames);
        Assert.Equal("gpt-test", frame["model"]!.GetValue<string>());
        Assert.False(frame.ContainsKey("max_output_tokens"));
        var metadata = frame["client_metadata"]!.AsObject();
        Assert.Equal(InstallationId, metadata[OpenAIAuthConstants.InstallationIdHeader]!.GetValue<string>());
        Assert.Equal("turn-1", metadata["turn_id"]!.GetValue<string>());
        Assert.Equal(
            useResponsesLite,
            metadata.ContainsKey("ws_request_header_x_openai_internal_codex_responses_lite"));
    }

    [Fact]
    public async Task FollowUpTurn_SendsOnlyNewItemsAfterTheCompletedResponse()
    {
        var identity = new ProviderConversationIdentity(
            "thread-cont", "thread-cont", null, null, "turn-1", "window-1", ProviderRequestKind.Turn, 1, "appserver", null);
        var history = new OpenAIResponsesProviderHistoryContext(
            identity,
            "openai",
            new DotCraft.Sessions.ProviderHistorySnapshot("gen-1", "window-1", [], null),
            [],
            appendAsync: null,
            replaceAsync: null,
            abortAsync: null,
            useUniqueUserItemIds: true);
        using var scope = ProviderRequestContextScope.Push(new ProviderRequestContext(
            identity, history, ConversationState: new ProviderConversationState(identity)));
        using var client = _provider.GetOpenAIResponsesChatClient(Runtime(useResponsesLite: true));
        var first = new ChatMessage(ChatRole.User, "one");

        await foreach (var _ in client.GetStreamingResponseAsync([first]))
        {
        }

        await foreach (var _ in client.GetStreamingResponseAsync([first, new ChatMessage(ChatRole.User, "two")]))
        {
        }

        Assert.Single(_server.Handshakes);
        var frames = _server.Frames;
        Assert.Equal(2, frames.Count);
        Assert.Equal("resp_1", frames[1]["previous_response_id"]?.GetValue<string>());
        var delta = Assert.Single(frames[1]["input"]!.AsArray());
        Assert.Contains("two", delta!.ToJsonString(), StringComparison.Ordinal);
    }

    private static EffectiveModelRuntime Runtime(bool useResponsesLite) => new(
        ProviderId: "openai",
        Model: "gpt-test",
        Protocol: ModelProviderProtocols.OpenAIResponses,
        DisplayName: "OpenAI (ChatGPT)",
        ApiKey: string.Empty,
        EndPoint: "https://chatgpt.test/backend-api/codex",
        NetworkTimeoutSeconds: 5,
        MaxOutputTokens: 1000,
        ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
        AuthMethod: ModelProviderAuthMethods.ChatGptOAuth,
        UseResponsesLite: useResponsesLite);

    private sealed class StaticAuthService : IOpenAIAuthService
    {
        public bool IsAuthenticated => true;
        public event Action<OpenAIAuthStatus>? LoggedIn { add { } remove { } }
        public event Action? LoggedOut { add { } remove { } }
        public OpenAIAuthStatus GetStatus() => new(
            true, "acct-ws", "pro", "test@example.com", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddHours(1));
        public Task<OpenAIAuthStatus> LoginAsync(bool openBrowser, Action<string>? onAuthorizationUrl, CancellationToken cancellationToken) =>
            Task.FromResult(GetStatus());
        public Task LogoutAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<string> GetAccessTokenAsync(bool forceRefresh, CancellationToken cancellationToken) =>
            Task.FromResult("access-token");
        public string? GetAccountId() => "acct-ws";
    }
}
