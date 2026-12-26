using System.IO.Pipelines;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

#pragma warning disable MEAI001

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleSpeechToTextTests
{
    private static readonly string[] EarlyEnd =
    [
        """{"serverContent":{"inputTranscription":{"text":"The first part."}}}""",
        """{"serverContent":{},"voiceActivity":{"type":"ACTIVITY_END","audioOffset":"0.5s"}}"""
    ];

    private readonly LiveServer _server = new();
    private readonly List<(HttpRequestMessage Request, JsonNode Body)> _uploads = [];
    private (HttpStatusCode Status, string Body) _uploadReply = (HttpStatusCode.OK,
        """{"status":"completed","steps":[{"type":"model_output","content":[{"type":"text","text":"Hello there."}]}]}""");

    [Fact]
    public async Task WholeRecordingIsSentInlineWithoutBeingStored()
    {
        using var client = Client();

        var response = await client.GetTextAsync(new MemoryStream([1, 2, 3]), new SpeechToTextOptions
        {
            SpeechLanguage = "zh-CN",
            AdditionalProperties = new() { [ProviderSpeechToText.MediaTypeProperty] = "audio/webm" }
        });

        Assert.Equal("Hello there.", response.Text);
        var (request, body) = Assert.Single(_uploads);
        Assert.Equal("test-key", Assert.Single(request.Headers.GetValues("x-goog-api-key")));
        Assert.DoesNotContain("test-key", request.RequestUri!.AbsoluteUri);
        Assert.False(body["store"]!.GetValue<bool>());
        var audio = Assert.Single(body["input"]!.AsArray())!;
        Assert.Equal("audio/webm", audio["mime_type"]!.GetValue<string>());
        Assert.Equal([1, 2, 3], Convert.FromBase64String(audio["data"]!.GetValue<string>()));
        Assert.Equal(["cmn-Hans-CN", "en-US"], Strings(body["generation_config"]!["transcription_config"]!["language_codes"]!));
    }

    [Fact]
    public async Task ARecordingWithoutSpeechIsEmpty()
    {
        _uploadReply = (HttpStatusCode.OK, """{"status":"completed"}""");
        using var client = Client();

        Assert.Equal(string.Empty, (await client.GetTextAsync(new MemoryStream([1]))).Text);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest, """{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}""", SpeechToTextFailure.AuthRequired)]
    [InlineData(HttpStatusCode.TooManyRequests, """{"error":{"code":429,"message":"Quota exceeded.","status":"RESOURCE_EXHAUSTED"}}""", SpeechToTextFailure.UsageLimit)]
    [InlineData(HttpStatusCode.BadRequest, """{"error":{"message":"The file is malformed.","code":"invalid_request"}}""", SpeechToTextFailure.Failed)]
    [InlineData(HttpStatusCode.OK, """{"status":"failed"}""", SpeechToTextFailure.Failed)]
    [InlineData(HttpStatusCode.OK, """{"status":"incomplete","steps":[{"type":"model_output","content":[{"type":"text","text":"Hello"}]}]}""", SpeechToTextFailure.Failed)]
    public async Task UploadFailuresAreClassified(HttpStatusCode status, string body, SpeechToTextFailure expected)
    {
        _uploadReply = (status, body);
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => client.GetTextAsync(new MemoryStream([1])));

        Assert.Equal(expected, failure.Failure);
    }

    [Fact]
    public async Task AStreamIsOneTurnAndWaitsForItsFinalText()
    {
        _server.AfterTurn =
        [
            """{"serverContent":{"interimInputTranscription":{"text":"hello wor"}}}""",
            """{"serverContent":{},"voiceActivity":{"type":"ACTIVITY_END","audioOffset":"0.1s"}}""",
            """{"serverContent":{"inputTranscription":{"text":"Hello world."}}}"""
        ];
        using var client = Client();

        var updates = await ReadAsync(client, new MemoryStream(new byte[9600]), 48_000);

        Assert.Equal(
            [(SpeechToTextResponseUpdateKind.TextUpdating, "hello wor"), (SpeechToTextResponseUpdateKind.TextUpdated, "Hello world.")],
            updates.Select(static update => (update.Kind, update.Text)));
        Assert.Single(updates.Select(static update => update.ResponseId).Distinct());
        var inputs = _server.Frames.Skip(1).Select(static frame => frame["realtimeInput"]!.AsObject()).ToList();
        Assert.True(inputs[0].ContainsKey("activityStart"));
        Assert.True(inputs[^1].ContainsKey("activityEnd"));
        Assert.Equal(3200, inputs[1..^1].Sum(static input => Convert.FromBase64String(input["audio"]!["data"]!.GetValue<string>()).Length));
        Assert.Equal(["ja-JP", "en-US"], Strings(_server.Frames[0]["setup"]!["inputAudioTranscription"]!["languageCodes"]!));
    }

    [Fact]
    public async Task ASilentStreamEndsWithoutText()
    {
        _server.AfterTurn = ["""{"serverContent":{},"voiceActivity":{"type":"ACTIVITY_END","audioOffset":"0.020s"}}"""];
        using var client = Client();

        Assert.Empty(await ReadAsync(client, new MemoryStream(new byte[640]), 16_000));
    }

    [Fact]
    public async Task ATurnThatEndsBeforeTheLastAudioFails()
    {
        _server.AfterTurn = EarlyEnd;
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, new MemoryStream(new byte[32_000]), 16_000));

        Assert.Equal(SpeechToTextFailure.Failed, failure.Failure);
    }

    [Fact]
    public async Task ATurnThatEndsDuringTheRecordingFails()
    {
        _server.DuringTurn = EarlyEnd;
        using var client = Client();
        var recording = new Pipe();
        await recording.Writer.WriteAsync(new byte[640]);

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, recording.Reader.AsStream(), 16_000));

        Assert.Equal(SpeechToTextFailure.Failed, failure.Failure);
    }

    [Theory]
    [InlineData("API key not valid. Please pass a valid API key.", SpeechToTextFailure.AuthRequired)]
    [InlineData("Resource has been exhausted (e.g. check quota).", SpeechToTextFailure.Network)]
    public async Task ACloseReasonIsClassified(string reason, SpeechToTextFailure expected)
    {
        _server.CloseReason = reason;
        using var client = Client();

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, new MemoryStream(new byte[640]), 16_000));

        Assert.Equal(expected, failure.Failure);
    }

    private ISpeechToTextClient Client()
    {
        var provider = new GoogleClientProvider(new StubTransport(async (request, cancellationToken) =>
        {
            _uploads.Add((request, JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!));
            return new HttpResponseMessage(_uploadReply.Status) { Content = new StringContent(_uploadReply.Body) };
        }))
        {
            ConnectSpeechAsync = (_, _, _) => Task.FromResult(_server.Connect())
        };
        return ((IProviderSpeechToText)provider).CreateSpeechToTextClient(new EffectiveModelRuntime(
            ProviderId: "google",
            Model: string.Empty,
            Protocol: ModelProviderProtocols.GoogleInteractions,
            DisplayName: "Google",
            ApiKey: "test-key",
            EndPoint: ModelProviderDefaults.DefaultGoogleEndpoint,
            NetworkTimeoutSeconds: 5,
            MaxOutputTokens: null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.GoogleInteractions)), accountId: null);
    }

    private static async Task<List<SpeechToTextResponseUpdate>> ReadAsync(ISpeechToTextClient client, Stream audio, int sampleRate)
    {
        var updates = new List<SpeechToTextResponseUpdate>();
        await foreach (var update in client.GetStreamingTextAsync(
                           audio, new() { SpeechSampleRate = sampleRate, SpeechLanguage = "ja" }))
            updates.Add(update);
        return updates;
    }

    private static IEnumerable<string> Strings(JsonNode array) => array.AsArray().Select(static item => item!.GetValue<string>());

    private sealed class StubTransport(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : IProviderHttpTransport
    {
        public HttpClient CreateClient(string providerId, Uri baseUri) => new(new Handler(send));

        private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
                send(request, cancellationToken);
        }
    }

    private sealed class LiveServer
    {
        public List<JsonObject> Frames { get; } = [];

        public string[] DuringTurn { get; set; } = [];

        public string[] AfterTurn { get; set; } = [];

        public string? CloseReason { get; set; }

        public WebSocket Connect()
        {
            var toServer = new Pipe();
            var toClient = new Pipe();
            _ = RunAsync(WebSocket.CreateFromStream(
                new DuplexStream(toServer.Reader.AsStream(), toClient.Writer.AsStream()),
                new WebSocketCreationOptions { IsServer = true }));
            return WebSocket.CreateFromStream(
                new DuplexStream(toClient.Reader.AsStream(), toServer.Writer.AsStream()),
                new WebSocketCreationOptions { IsServer = false });
        }

        private async Task RunAsync(WebSocket socket)
        {
            var buffer = new byte[64 * 1024];
            while (true)
            {
                using var message = new MemoryStream();
                WebSocketReceiveResult result;
                do
                {
                    result = await socket.ReceiveAsync(buffer, CancellationToken.None);
                    message.Write(buffer, 0, result.Count);
                } while (!result.EndOfMessage);
                var frame = JsonNode.Parse(message.ToArray())!.AsObject();
                Frames.Add(frame);
                if (CloseReason is not null)
                {
                    await socket.CloseOutputAsync(WebSocketCloseStatus.InvalidPayloadData, CloseReason, CancellationToken.None);
                    return;
                }

                if (frame.ContainsKey("setup"))
                    await SendAsync(socket, """{"setupComplete":{}}""");
                else if (frame["realtimeInput"] is JsonObject input && !input.ContainsKey("audio"))
                    foreach (var reply in input.ContainsKey("activityStart") ? DuringTurn : AfterTurn)
                        await SendAsync(socket, reply);
            }
        }

        private static Task SendAsync(WebSocket socket, string message) =>
            socket.SendAsync(Encoding.UTF8.GetBytes(message), WebSocketMessageType.Binary, true, CancellationToken.None);
    }

    private sealed class DuplexStream(Stream input, Stream output) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() => output.Flush();
        public override Task FlushAsync(CancellationToken cancellationToken) => output.FlushAsync(cancellationToken);
        public override int Read(byte[] buffer, int offset, int count) => input.Read(buffer, offset, count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => input.ReadAsync(buffer, cancellationToken);
        public override void Write(byte[] buffer, int offset, int count) => output.Write(buffer, offset, count);
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default) => output.WriteAsync(buffer, cancellationToken);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
