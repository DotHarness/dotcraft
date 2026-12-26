using System.Net;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

#pragma warning disable MEAI001

namespace DotCraft.Tests.Agents;

public sealed class ChatGptSpeechToTextTests : IAsyncDisposable
{
    private readonly FakeResponsesWebSocketServer _server = new();
    private readonly SwitchableAuthService _auth = new();
    private readonly UploadHandler _uploads = new();

    public ValueTask DisposeAsync() => _server.DisposeAsync();

    [Fact]
    public async Task WholeRecordingRefreshesARejectedTokenOnce()
    {
        _uploads.Respond = request => request.Token == "access-token"
            ? new HttpResponseMessage(HttpStatusCode.Unauthorized)
            : Json("""{"text":" Hello there. "}""");
        using var client = Client("acct-1");

        var response = await client.GetTextAsync(new MemoryStream([1, 2, 3]), Media("audio/webm"));

        Assert.Equal("Hello there.", response.Text);
        Assert.Equal(["access-token", "refreshed-token"], _uploads.Requests.Select(request => request.Token));
        Assert.All(_uploads.Requests, request =>
        {
            Assert.Equal("https://chatgpt.com/backend-api/transcribe", request.Url);
            Assert.Equal("acct-1", request.AccountId);
            Assert.Equal("audio/webm", request.MediaType);
            Assert.Equal([1, 2, 3], request.Audio);
        });
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "", SpeechToTextFailure.AuthRequired)]
    [InlineData(HttpStatusCode.TooManyRequests, "", SpeechToTextFailure.UsageLimit)]
    [InlineData(HttpStatusCode.Forbidden, "<html>challenge</html>", SpeechToTextFailure.Failed)]
    [InlineData(HttpStatusCode.OK, "{}", SpeechToTextFailure.Failed)]
    public async Task WholeRecordingReportsProviderFailures(HttpStatusCode status, string body, SpeechToTextFailure expected)
    {
        _uploads.Respond = _ => new HttpResponseMessage(status) { Content = new StringContent(body) };
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => client.GetTextAsync(new MemoryStream([1])));

        Assert.Equal(expected, failure.Failure);
    }

    [Fact]
    public async Task AnotherAccountIsRefusedBeforeAudioIsSent()
    {
        using var client = Client("acct-other");

        var whole = await Assert.ThrowsAsync<SpeechToTextException>(() => client.GetTextAsync(new MemoryStream([1])));
        var stream = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, new MemoryStream([1, 2])));

        Assert.Equal(SpeechToTextFailure.AuthRequired, whole.Failure);
        Assert.Equal(SpeechToTextFailure.AuthRequired, stream.Failure);
        Assert.Empty(_uploads.Requests);
        Assert.Empty(_server.Handshakes);
    }

    [Fact]
    public async Task StreamSendsAudioInOrderAndKeepsTheLatestRevisions()
    {
        _server.Respond = async (connection, frame) =>
        {
            switch (Type(frame))
            {
                case "session.start":
                    await connection.SendAsync(Event("session.started"));
                    break;
                case "session.close":
                    await connection.SendAsync(new JsonObject { ["type"] = "session.stop_requested" });
                    await connection.SendAsync(Transcript("transcript.segment", "a", 2, "Hello"));
                    await connection.SendAsync(Transcript("transcript.segment", "a", 1, "stale"));
                    await connection.SendAsync(Transcript("transcript.final", "a", 3, "Hello there."));
                    await connection.SendAsync(Transcript("transcript.segment", "a", 4, "late"));
                    await connection.SendAsync(Closed());
                    break;
            }
        };
        using var client = Client();
        var audio = Enumerable.Range(0, 40_000).Select(static value => (byte)value).ToArray();

        var updates = await ReadAsync(client, new MemoryStream(audio));

        Assert.Equal(
            [(SpeechToTextResponseUpdateKind.TextUpdating, "Hello"), (SpeechToTextResponseUpdateKind.TextUpdated, "Hello there.")],
            updates.Select(update => (update.Kind!, update.Text)));
        Assert.All(updates, update => Assert.Equal("a", update.ResponseId));
        var frames = _server.Frames;
        Assert.Equal(16_000, frames[0]["config"]!["sample_rate_hz"]!.GetValue<int>());
        var sent = frames.Where(frame => Type(frame) == "audio.append")
            .SelectMany(frame => Convert.FromBase64String(frame["audio"]!.GetValue<string>())).ToArray();
        Assert.Equal([.. audio, .. new byte[8_000]], sent);
        Assert.Equal("session.close", Type(frames[^1]));
    }

    [Fact]
    public async Task StreamAsksTheCallerToStopWhileAudioIsOpen()
    {
        _server.Respond = async (connection, frame) =>
        {
            if (Type(frame) == "session.start")
            {
                await connection.SendAsync(Event("session.started"));
                await connection.SendAsync(Event("session.stop_requested"));
            }
            else if (Type(frame) == "session.close")
            {
                await connection.SendAsync(Closed());
            }
        };
        using var client = Client();
        var audio = new System.IO.Pipelines.Pipe();

        var updates = new List<SpeechToTextResponseUpdate>();
        await foreach (var update in client.GetStreamingTextAsync(audio.Reader.AsStream(), Rate()))
        {
            updates.Add(update);
            await audio.Writer.CompleteAsync();
        }

        Assert.Equal(ProviderSpeechToText.StopRequested, Assert.Single(updates).Kind);
        Assert.DoesNotContain(_server.Frames, frame => Type(frame) == "audio.append");
    }

    [Theory]
    [InlineData("segment-only", SpeechToTextFailure.Failed)]
    [InlineData("failed", SpeechToTextFailure.Failed)]
    [InlineData("disconnect", SpeechToTextFailure.Network)]
    public async Task IncompleteStreamsFail(string ending, SpeechToTextFailure expected)
    {
        _server.Respond = async (connection, frame) =>
        {
            if (Type(frame) == "session.start")
                await connection.SendAsync(Event("session.started"));
            if (Type(frame) != "session.close")
                return;
            await connection.SendAsync(Transcript("transcript.segment", "a", 1, "Hello"));
            if (ending == "disconnect")
                await connection.CloseAsync(System.Net.WebSockets.WebSocketCloseStatus.InternalServerError);
            else
                await connection.SendAsync(ending == "failed" ? Event("transcript.failed") : Closed());
        };
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, new MemoryStream([1, 2])));

        Assert.Equal(expected, failure.Failure);
    }

    [Fact]
    public async Task SigningOutEndsAnOpenStream()
    {
        _server.Respond = (connection, frame) => Type(frame) == "session.start"
            ? connection.SendAsync(Event("session.started"))
            : Task.CompletedTask;
        using var client = Client();
        var audio = new System.IO.Pipelines.Pipe();
        await audio.Writer.WriteAsync(new byte[2]);
        var reading = ReadAsync(client, audio.Reader.AsStream());
        while (!_server.Frames.Any(frame => Type(frame) == "audio.append"))
            await Task.Delay(5);

        _auth.SignOut();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => reading.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(SpeechToTextFailure.AuthRequired, failure.Failure);
    }

    [Theory]
    [InlineData(403, false, SpeechToTextFailure.AuthRequired, 2)]
    [InlineData(403, true, SpeechToTextFailure.Failed, 1)]
    [InlineData(429, false, SpeechToTextFailure.UsageLimit, 1)]
    public async Task RejectedHandshakesAreClassified(int status, bool challenged, SpeechToTextFailure expected, int attempts)
    {
        _server.RejectHandshake = _ => status;
        if (challenged)
            _server.HandshakeResponseHeaders = new Dictionary<string, string> { ["cf-mitigated"] = "challenge" };
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, new MemoryStream([1, 2])));

        Assert.Equal(expected, failure.Failure);
        Assert.Equal(attempts, _server.Handshakes.Count);
    }

    private ISpeechToTextClient Client(string? accountId = null)
    {
        var provider = new OpenAIClientProvider(_auth, null, _uploads, chatGptWebSocketConnector: _server);
        return ((IProviderSpeechToText)provider).CreateSpeechToTextClient(new EffectiveModelRuntime(
            ProviderId: "openai",
            Model: string.Empty,
            Protocol: ModelProviderProtocols.OpenAIResponses,
            DisplayName: "OpenAI (ChatGPT)",
            ApiKey: string.Empty,
            EndPoint: "https://chatgpt.test/backend-api/codex",
            NetworkTimeoutSeconds: 5,
            MaxOutputTokens: null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
            AuthMethod: ModelProviderAuthMethods.ChatGptOAuth), accountId);
    }

    private static async Task<List<SpeechToTextResponseUpdate>> ReadAsync(ISpeechToTextClient client, Stream audio)
    {
        var updates = new List<SpeechToTextResponseUpdate>();
        await foreach (var update in client.GetStreamingTextAsync(audio, Rate()))
            updates.Add(update);
        return updates;
    }

    private static SpeechToTextOptions Rate() => new() { SpeechSampleRate = 16_000 };

    private static SpeechToTextOptions Media(string mediaType) => new()
    {
        AdditionalProperties = new() { [ProviderSpeechToText.MediaTypeProperty] = mediaType }
    };

    private static string? Type(JsonObject frame) => frame["type"]?.GetValue<string>();

    private static JsonObject Event(string type) => new() { ["type"] = type };

    private static JsonObject Transcript(string type, string id, int revision, string text) => new()
    {
        ["type"] = type,
        ["utterance_id"] = id,
        ["revision"] = revision,
        ["text"] = text
    };

    private static JsonObject Closed() => new()
    {
        ["type"] = "session.updated",
        ["session"] = new JsonObject { ["status"] = "closed" }
    };

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body) };

    private sealed record Upload(string? Url, string? Token, string? AccountId, string? MediaType, byte[] Audio);

    private sealed class UploadHandler : HttpMessageHandler
    {
        public List<Upload> Requests { get; } = [];

        public Func<Upload, HttpResponseMessage> Respond { get; set; } = _ => Json("""{"text":"ok"}""");

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var file = Assert.Single((MultipartFormDataContent)request.Content!);
            var upload = new Upload(
                request.RequestUri?.ToString(),
                request.Headers.Authorization?.Parameter,
                request.Headers.TryGetValues("chatgpt-account-id", out var accounts) ? accounts.Single() : null,
                file.Headers.ContentType?.MediaType,
                await file.ReadAsByteArrayAsync(cancellationToken));
            Requests.Add(upload);
            return Respond(upload);
        }
    }

    private sealed class SwitchableAuthService : IOpenAIAuthService
    {
        public bool IsAuthenticated { get; private set; } = true;
        public event Action<OpenAIAuthStatus>? LoggedIn { add { } remove { } }
        public event Action? LoggedOut;

        public void SignOut()
        {
            IsAuthenticated = false;
            LoggedOut?.Invoke();
        }

        public OpenAIAuthStatus GetStatus() => new(IsAuthenticated, GetAccountId(), "pro", null, null, null);
        public Task<OpenAIAuthStatus> LoginAsync(bool openBrowser, Action<string>? onAuthorizationUrl, CancellationToken cancellationToken) =>
            Task.FromResult(GetStatus());
        public Task LogoutAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<string> GetAccessTokenAsync(bool forceRefresh, CancellationToken cancellationToken) =>
            Task.FromResult(forceRefresh ? "refreshed-token" : "access-token");
        public string? GetAccountId() => IsAuthenticated ? "acct-1" : null;
    }
}
