using System.Net;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

#pragma warning disable MEAI001

namespace DotCraft.Tests.Agents;

public sealed class OpenAISpeechToTextTests : IAsyncDisposable
{
    private const string Delta = "conversation.item.input_audio_transcription.delta";
    private const string CompletedEvent = "conversation.item.input_audio_transcription.completed";
    private const string FailedEvent = "conversation.item.input_audio_transcription.failed";

    private readonly FakeResponsesWebSocketServer _server = new();
    private readonly UploadHandler _uploads = new();

    public ValueTask DisposeAsync() => _server.DisposeAsync();

    [Fact]
    public async Task WholeRecordingIsUploadedWithTheApiKey()
    {
        using var client = Client("sk-test");

        var response = await client.GetTextAsync(new MemoryStream([1, 2, 3]), new SpeechToTextOptions
        {
            AdditionalProperties = new() { [ProviderSpeechToText.MediaTypeProperty] = "audio/webm" }
        });

        Assert.Equal("Hello there.", response.Text);
        var upload = Assert.Single(_uploads.Requests);
        Assert.Equal("https://api.openai.com/v1/audio/transcriptions", upload.Url);
        Assert.Equal("sk-test", upload.Token);
        Assert.Equal("gpt-transcribe", upload.Model);
        Assert.Equal([1, 2, 3], upload.Audio);
        Assert.EndsWith(".webm", upload.FileName);
    }

    [Fact]
    public async Task ARejectedOrMissingKeyIsNotRetried()
    {
        _uploads.Status = HttpStatusCode.Unauthorized;
        _server.RejectHandshake = _ => 401;
        using var rejected = Client("sk-test");
        using var missing = Client(string.Empty);

        foreach (var client in new[] { rejected, missing })
        {
            var whole = await Assert.ThrowsAsync<SpeechToTextException>(() => client.GetTextAsync(new MemoryStream([1])));
            var stream = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, [1, 2], 24_000));
            Assert.Equal(SpeechToTextFailure.AuthRequired, whole.Failure);
            Assert.Equal(SpeechToTextFailure.AuthRequired, stream.Failure);
        }

        Assert.Single(_uploads.Requests);
        Assert.Single(_server.Handshakes);
    }

    [Fact]
    public async Task StreamCommitsOneTurnAndReturnsWholeText()
    {
        Answer(Transcription(Delta, "delta", "Hello"), Transcription(Delta, "delta", " their"), Transcription(CompletedEvent, "transcript", "Hello there."));
        using var client = Client("sk-test");

        var updates = await ReadAsync(client, Tone(440, 48_000, seconds: 1), 48_000);

        Assert.Equal(
            [
                (SpeechToTextResponseUpdateKind.TextUpdating, "Hello"),
                (SpeechToTextResponseUpdateKind.TextUpdating, "Hello their"),
                (SpeechToTextResponseUpdateKind.TextUpdated, "Hello there.")
            ],
            updates.Select(update => (update.Kind!, update.Text)));
        Assert.Single(updates.Select(update => update.ResponseId).Distinct());
        Assert.Equal("gpt-live-transcribe",
            _server.Frames[0]["session"]!["audio"]!["input"]!["transcription"]!["model"]!.GetValue<string>());
        Assert.Single(_server.Frames, frame => Type(frame) == "input_audio_buffer.commit");
        Assert.Equal("input_audio_buffer.commit", Type(_server.Frames[^1]));
    }

    [Fact]
    public async Task ALongStreamIsSplitAtPausesAndKeepsEveryTurnInOrder()
    {
        var turns = 0;
        _server.Respond = async (connection, frame) =>
        {
            if (Type(frame) == "session.update")
                await connection.SendAsync(new JsonObject { ["type"] = "session.updated" });
            if (Type(frame) != "input_audio_buffer.commit")
                return;
            turns++;
            await connection.SendAsync(new JsonObject { ["type"] = "input_audio_buffer.committed", ["item_id"] = $"item-{turns}" });
            if (turns < 3)
                return;
            foreach (var turn in new[] { 3, 1, 2 })
                await connection.SendAsync(Transcription(CompletedEvent, "transcript", $"Turn {turn}.", $"item-{turn}"));
        };
        using var client = Client("sk-test");
        byte[] speechWithOnePause = [.. Tone(440, 24_000, seconds: 35), .. new byte[24_000], .. Tone(440, 24_000, seconds: 70)];

        var updates = await ReadAsync(client, speechWithOnePause, 24_000);

        Assert.Equal(["item-1", "item-2", "item-3"], updates.Select(update => update.ResponseId).Distinct());
        Assert.Equal(["Turn 3.", "Turn 1.", "Turn 2."],
            updates.Where(update => update.Kind == SpeechToTextResponseUpdateKind.TextUpdated).Select(update => update.Text));
        var seconds = TurnBytes().Select(static bytes => bytes / 48_000d).ToArray();
        Assert.InRange(seconds[0], 35.2, 35.5);
        Assert.Equal(60, seconds[1], tolerance: 0.2);
        Assert.Equal(105.5, seconds.Sum(), tolerance: 0.001);
    }

    [Theory]
    [InlineData(16_000)]
    [InlineData(24_000)]
    [InlineData(44_100)]
    [InlineData(48_000)]
    public async Task StreamAudioIsResampledAcrossFrames(int sampleRate)
    {
        Answer(Transcription(CompletedEvent, "transcript", ""));
        using var client = Client("sk-test");

        await ReadAsync(client, Tone(440, sampleRate, seconds: 1), sampleRate);

        var expected = MemoryMarshal.Cast<byte, short>(Tone(440, 24_000, seconds: 1)).ToArray();
        var actual = MemoryMarshal.Cast<byte, short>(SentAudio()).ToArray();
        Assert.Equal(expected.Length, actual.Length);
        Assert.All(Enumerable.Range(100, expected.Length - 200), index => Assert.InRange(actual[index] - expected[index], -100, 100));
    }

    [Fact]
    public async Task SoundAboveTheTargetRangeDoesNotAlias()
    {
        Answer(Transcription(CompletedEvent, "transcript", ""));
        using var client = Client("sk-test");

        await ReadAsync(client, Tone(18_000, 48_000, seconds: 1), 48_000);

        var actual = MemoryMarshal.Cast<byte, short>(SentAudio()).ToArray();
        Assert.InRange(actual[100..^100].Max(static sample => Math.Abs((int)sample)), 0, 200);
    }

    [Fact]
    public async Task AShortStreamIsPaddedToTheMinimumTurn()
    {
        Answer(Transcription(CompletedEvent, "transcript", ""));
        using var client = Client("sk-test");

        Assert.Equal(string.Empty, Assert.Single(await ReadAsync(client, [1, 0], 24_000)).Text);

        Assert.Equal(4_800, SentAudio().Length);
    }

    [Theory]
    [InlineData("error", "insufficient_quota", SpeechToTextFailure.UsageLimit)]
    [InlineData("error", "invalid_value", SpeechToTextFailure.Failed)]
    [InlineData(FailedEvent, "audio_unintelligible", SpeechToTextFailure.Failed)]
    public async Task ServerErrorsFailTheStream(string type, string code, SpeechToTextFailure expected)
    {
        Answer(new JsonObject { ["type"] = type, ["error"] = new JsonObject { ["code"] = code } });
        using var client = Client("sk-test");

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, [1, 0], 24_000));

        Assert.Equal(expected, failure.Failure);
    }

    [Fact]
    public async Task AKeyRejectedAfterConnectingReceivesNoAudio()
    {
        _server.Respond = (connection, _) => connection.SendAsync(new JsonObject
        {
            ["type"] = "error",
            ["error"] = new JsonObject { ["code"] = "invalid_api_key" }
        });
        using var client = Client("sk-test");

        var failure = await Assert.ThrowsAsync<SpeechToTextException>(() => ReadAsync(client, [1, 0], 24_000));

        Assert.Equal(SpeechToTextFailure.AuthRequired, failure.Failure);
        Assert.Equal("session.update", Type(Assert.Single(_server.Frames)));
    }

    private void Answer(params JsonObject[] afterCommit) => _server.Respond = async (connection, frame) =>
    {
        if (Type(frame) == "session.update")
            await connection.SendAsync(new JsonObject { ["type"] = "session.updated" });
        if (Type(frame) != "input_audio_buffer.commit")
            return;
        foreach (var message in afterCommit)
            await connection.SendAsync(message);
    };

    private ISpeechToTextClient Client(string apiKey)
    {
        var provider = new OpenAIClientProvider(null, null, _uploads, chatGptWebSocketConnector: _server);
        return ((IProviderSpeechToText)provider).CreateSpeechToTextClient(new EffectiveModelRuntime(
            ProviderId: "openai",
            Model: string.Empty,
            Protocol: ModelProviderProtocols.OpenAIResponses,
            DisplayName: "OpenAI",
            ApiKey: apiKey,
            EndPoint: ModelProviderDefaults.DefaultOpenAIEndpoint,
            NetworkTimeoutSeconds: 5,
            MaxOutputTokens: null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses)), accountId: null);
    }

    private static async Task<List<SpeechToTextResponseUpdate>> ReadAsync(ISpeechToTextClient client, byte[] pcm, int sampleRate)
    {
        var updates = new List<SpeechToTextResponseUpdate>();
        await foreach (var update in client.GetStreamingTextAsync(new MemoryStream(pcm), new() { SpeechSampleRate = sampleRate }))
            updates.Add(update);
        return updates;
    }

    private byte[] SentAudio() => _server.Frames
        .Where(static frame => Type(frame) == "input_audio_buffer.append")
        .SelectMany(static frame => Convert.FromBase64String(frame["audio"]!.GetValue<string>()))
        .ToArray();

    private List<int> TurnBytes()
    {
        var turns = new List<int> { 0 };
        foreach (var frame in _server.Frames)
        {
            if (Type(frame) == "input_audio_buffer.append")
                turns[^1] += Convert.FromBase64String(frame["audio"]!.GetValue<string>()).Length;
            else if (Type(frame) == "input_audio_buffer.commit")
                turns.Add(0);
        }

        return turns;
    }

    private static byte[] Tone(double frequency, int sampleRate, int seconds) => MemoryMarshal.AsBytes<short>(
        Enumerable.Range(0, sampleRate * seconds)
            .Select(index => (short)(10_000 * Math.Sin(2 * Math.PI * frequency * index / sampleRate)))
            .ToArray()).ToArray();

    private static string? Type(JsonObject frame) => frame["type"]?.GetValue<string>();

    private static JsonObject Transcription(string type, string field, string text, string id = "item-1") => new()
    {
        ["type"] = type,
        ["item_id"] = id,
        [field] = text
    };

    private sealed record Upload(string? Url, string? Token, string? Model, string? FileName, byte[] Audio);

    private sealed class UploadHandler : HttpMessageHandler
    {
        public List<Upload> Requests { get; } = [];

        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var parts = ((MultipartFormDataContent)request.Content!).ToDictionary(static part => part.Headers.ContentDisposition!.Name!);
            Requests.Add(new Upload(
                request.RequestUri?.ToString(),
                request.Headers.Authorization?.Parameter,
                await parts["model"].ReadAsStringAsync(cancellationToken),
                parts["file"].Headers.ContentDisposition!.FileName,
                await parts["file"].ReadAsByteArrayAsync(cancellationToken)));
            return new HttpResponseMessage(Status) { Content = new StringContent("""{"text":"Hello there."}""") };
        }
    }
}
