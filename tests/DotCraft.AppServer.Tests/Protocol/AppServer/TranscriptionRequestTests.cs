using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Xunit;

#pragma warning disable MEAI001

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class TranscriptionRequestTests : IDisposable
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(5);
    private readonly SpeechProvider _speech = new();
    private readonly AppConfig _config = new()
    {
        ProviderId = "openai",
        Providers = new(StringComparer.OrdinalIgnoreCase)
        {
            ["openai"] = new() { Protocol = ModelProviderProtocols.OpenAIResponses, AuthMethod = ModelProviderAuthMethods.ChatGptOAuth },
            ["keyed"] = new() { Protocol = ModelProviderProtocols.OpenAIChatCompletions, ApiKey = "sk-test" },
            ["compatible"] = new()
            {
                Protocol = ModelProviderProtocols.OpenAIResponses, ApiKey = "sk-test", EndPoint = "https://models.example/v1"
            },
            ["gemini"] = new() { Protocol = ModelProviderProtocols.GoogleInteractions, ApiKey = "test" },
            ["gemini-proxy"] = new()
            {
                Protocol = ModelProviderProtocols.GoogleInteractions, ApiKey = "test", EndPoint = "https://models.example/v1"
            }
        }
    };
    private readonly AppServerTestHarness _harness;

    public TranscriptionRequestTests() => _harness = new AppServerTestHarness(
        appConfigMonitor: new AppConfigMonitor(_config),
        modelRuntimeResolver: new ModelProviderRegistry([_speech]));

    public void Dispose() => _harness.Dispose();

    [Fact]
    public async Task InitializeAdvertisesTranscriptionAndProvidersReportSupport()
    {
        using var initialized = await _harness.InitializeAsync();
        Assert.True(initialized.RootElement.GetProperty("result").GetProperty("capabilities").GetProperty("transcription").GetBoolean());

        var supported = ProviderContractMapper.BuildProviderInfos(_config)
            .Where(provider => provider.SupportsTranscription is { IsSet: true, Value: true }).Select(provider => provider.Id);
        Assert.Equal(["gemini", "keyed", "openai"], supported);
        Assert.Equal("notSupported", ErrorCode(await Send("transcription/create", Recording("compatible"))));

        _config.ModelService = new AppConfig.ModelServiceConfig { Endpoint = "https://models.example", Token = "test" };
        _config.Providers["service"] = _config.Providers["keyed"].Clone();
        _config.Providers["service"].IsRemote = true;
        Assert.Equal(["gemini", "keyed", "openai"], ProviderContractMapper.BuildProviderInfos(_config)
            .Where(provider => provider.SupportsTranscription is { IsSet: true, Value: true }).Select(provider => provider.Id));
        Assert.Equal("notSupported", ErrorCode(await Send("transcription/create", Recording("service"))));
    }

    [Fact]
    public async Task CreateTranscribesARecordingForTheRequestedAccount()
    {
        await _harness.InitializeAsync();

        var response = await Send("transcription/create",
            new { providerId = "openai", accountId = "acct-1", language = "ja", mimeType = "audio/webm", data = "AQID" });

        Assert.Equal("audio/webm:3", response.GetProperty("result").GetProperty("text").GetString());
        Assert.Equal("acct-1", _speech.AccountId);
        Assert.Equal("ja", _speech.Language);
    }

    [Theory]
    [InlineData(SpeechToTextFailure.AuthRequired, "authRequired")]
    [InlineData(SpeechToTextFailure.UsageLimit, "usageLimit")]
    [InlineData(SpeechToTextFailure.Network, "networkError")]
    [InlineData(SpeechToTextFailure.Failed, "transcriptionFailed")]
    public async Task ProviderFailuresHaveStableCodes(SpeechToTextFailure failure, string expected)
    {
        _speech.Failure = failure;
        await _harness.InitializeAsync();

        var created = await Send("transcription/create", Recording());
        var streamId = await Start();
        var finished = await Send("transcription/stream/finish", new { streamId });

        Assert.Equal(AppServerErrors.TranscriptionErrorCode, created.GetProperty("error").GetProperty("code").GetInt32());
        Assert.Equal(expected, ErrorCode(created));
        Assert.Equal(expected, ErrorCode(finished));
    }

    [Theory]
    [InlineData("missing", "audio/wav", "AQID")]
    [InlineData("openai", "audio/mp3", "AQID")]
    [InlineData("openai", "audio/wav", "not base64")]
    [InlineData("openai", "audio/wav", "")]
    public async Task CreateRejectsInvalidRecordings(string providerId, string mimeType, string data)
    {
        await _harness.InitializeAsync();

        var response = await Send("transcription/create", new { providerId, mimeType, data });

        Assert.Equal(AppServerErrors.InvalidParamsCode, response.GetProperty("error").GetProperty("code").GetInt32());
    }

    [Fact]
    public async Task StreamJoinsUtterancesAndReturnsOnlyFinalText()
    {
        await _harness.InitializeAsync();
        var streamId = await Start();
        byte[] audio = [1, 2, 3, 4, 5, 6];
        Append(streamId, audio[..2]);
        Append("unknown", [9, 9]);
        Append(streamId, audio[2..]);
        var call = await _speech.NextStreamAsync();

        await call.EmitAsync(SpeechToTextResponseUpdateKind.TextUpdating, "a", "Hel");
        Assert.Equal("Hel", await NextText(streamId));
        await call.EmitAsync(SpeechToTextResponseUpdateKind.TextUpdating, "b", "wor");
        Assert.Equal("Hel wor", await NextText(streamId));
        await call.EmitAsync(SpeechToTextResponseUpdateKind.TextUpdated, "a", "Hello");
        Assert.Equal("Hello wor", await NextText(streamId));
        await call.EmitAsync(ProviderSpeechToText.StopRequested, null, "");
        using (var stop = await _harness.Transport.ReadNextSentAsync(Patience))
            Assert.Equal("transcription/stream/stopRequested", stop.RootElement.GetProperty("method").GetString());

        var finishing = _harness.ExecuteRequestAsync(_harness.BuildRequest("transcription/stream/finish", new { streamId }));
        Assert.Equal(audio, await call.Audio.WaitAsync(Patience));
        call.Complete();
        await finishing.WaitAsync(Patience);
        using var finished = await _harness.Transport.ReadNextSentAsync(Patience);

        Assert.Equal("Hello", finished.RootElement.GetProperty("result").GetProperty("text").GetString());
        Assert.Equal(48_000, call.SampleRate);
        Assert.Equal("zh-Hans", _speech.Language);
        Assert.Equal(AppServerErrors.InvalidParamsCode,
            (await Send("transcription/stream/finish", new { streamId })).GetProperty("error").GetProperty("code").GetInt32());
    }

    [Fact]
    public async Task ConnectionHoldsTwoStreamsAndCancellingFreesOne()
    {
        await _harness.InitializeAsync();
        var first = await Start();
        var call = await _speech.NextStreamAsync();
        await Start();
        Assert.Equal(AppServerErrors.InvalidRequestCode,
            (await Send("transcription/stream/start", new { providerId = "openai", sampleRate = 48_000 }))
            .GetProperty("error").GetProperty("code").GetInt32());

        Assert.True((await Send("transcription/stream/cancel", new { streamId = first })).TryGetProperty("result", out _));
        await call.Cancelled.WaitAsync(Patience);
        await Start();
    }

    [Fact]
    public async Task ClosingTheConnectionCancelsItsStreams()
    {
        await _harness.InitializeAsync();
        await Start();
        var call = await _speech.NextStreamAsync();

        _harness.Connection.MarkClosed();

        await call.Cancelled.WaitAsync(Patience);
    }

    [Fact]
    public async Task MalformedStreamAudioFailsTheFinish()
    {
        await _harness.InitializeAsync();
        var streamId = await Start();
        Append(streamId, [1, 2, 3]);

        var finished = await Send("transcription/stream/finish", new { streamId });

        Assert.Equal(AppServerErrors.InvalidParamsCode, finished.GetProperty("error").GetProperty("code").GetInt32());
    }

    private static object Recording(string providerId = "openai") => new { providerId, mimeType = "audio/webm", data = "AQID" };

    private async Task<string> Start()
    {
        var response = await Send("transcription/stream/start", new { providerId = "openai", language = "zh-Hans", sampleRate = 48_000 });
        return response.GetProperty("result").GetProperty("streamId").GetString()!;
    }

    private void Append(string streamId, byte[] pcm) => Assert.True(_harness.Handler.HandleNotification(
        _harness.BuildNotification("transcription/stream/append", new { streamId, data = Convert.ToBase64String(pcm) })));

    private async Task<string?> NextText(string streamId)
    {
        using var message = await _harness.Transport.ReadNextSentAsync(Patience);
        Assert.Equal("transcription/stream/updated", message.RootElement.GetProperty("method").GetString());
        var parameters = message.RootElement.GetProperty("params");
        Assert.Equal(streamId, parameters.GetProperty("streamId").GetString());
        return parameters.GetProperty("text").GetString();
    }

    private async Task<JsonElement> Send(string method, object parameters)
    {
        await _harness.ExecuteRequestAsync(_harness.BuildRequest(method, parameters));
        using var message = await _harness.Transport.ReadNextSentAsync(Patience);
        return message.RootElement.Clone();
    }

    private static string? ErrorCode(JsonElement response) =>
        response.GetProperty("error").GetProperty("data").GetProperty("code").GetString();

    private sealed class SpeechProvider : IModelProvider, IProviderSpeechToText
    {
        private readonly System.Threading.Channels.Channel<StreamCall> _streams =
            System.Threading.Channels.Channel.CreateUnbounded<StreamCall>();

        public SpeechToTextFailure? Failure { get; set; }
        public string? AccountId { get; private set; }
        public string? Language { get; private set; }
        public IReadOnlyCollection<string> Protocols => [ModelProviderProtocols.OpenAIResponses];
        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => throw new NotSupportedException();

        public ISpeechToTextClient CreateSpeechToTextClient(EffectiveModelRuntime runtime, string? accountId)
        {
            AccountId = accountId;
            return new SpeechClient(this);
        }

        public Task<StreamCall> NextStreamAsync() => _streams.Reader.ReadAsync().AsTask().WaitAsync(Patience);

        private sealed class SpeechClient(SpeechProvider provider) : ISpeechToTextClient
        {
            public async Task<SpeechToTextResponse> GetTextAsync(Stream audio, SpeechToTextOptions? options, CancellationToken cancellationToken)
            {
                if (provider.Failure is { } failure)
                    throw new SpeechToTextException(failure);
                provider.Language = options!.SpeechLanguage;
                using var bytes = new MemoryStream();
                await audio.CopyToAsync(bytes, cancellationToken);
                return new($"{options.AdditionalProperties![ProviderSpeechToText.MediaTypeProperty]}:{bytes.Length}");
            }

            public async IAsyncEnumerable<SpeechToTextResponseUpdate> GetStreamingTextAsync(
                Stream audio, SpeechToTextOptions? options, [EnumeratorCancellation] CancellationToken cancellationToken)
            {
                if (provider.Failure is { } failure)
                    throw new SpeechToTextException(failure);
                provider.Language = options!.SpeechLanguage;
                var call = new StreamCall(audio, options.SpeechSampleRate, cancellationToken);
                provider._streams.Writer.TryWrite(call);
                await foreach (var update in call.Updates(cancellationToken))
                    yield return update;
            }

            public object? GetService(Type serviceType, object? serviceKey = null) => null;
            public void Dispose() { }
        }
    }

    private sealed class StreamCall
    {
        private readonly System.Threading.Channels.Channel<SpeechToTextResponseUpdate> _updates =
            System.Threading.Channels.Channel.CreateUnbounded<SpeechToTextResponseUpdate>();
        private readonly TaskCompletionSource _cancelled = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public StreamCall(Stream audio, int? sampleRate, CancellationToken cancellationToken)
        {
            SampleRate = sampleRate;
            cancellationToken.Register(() => _cancelled.TrySetResult());
            Audio = ReadAsync(audio, cancellationToken);
        }

        public int? SampleRate { get; }
        public Task<byte[]> Audio { get; }
        public Task Cancelled => _cancelled.Task;

        public ValueTask EmitAsync(SpeechToTextResponseUpdateKind kind, string? id, string text) =>
            _updates.Writer.WriteAsync(new SpeechToTextResponseUpdate(text) { Kind = kind, ResponseId = id });

        public void Complete() => _updates.Writer.Complete();

        public IAsyncEnumerable<SpeechToTextResponseUpdate> Updates(CancellationToken cancellationToken) =>
            _updates.Reader.ReadAllAsync(cancellationToken);

        private static async Task<byte[]> ReadAsync(Stream audio, CancellationToken cancellationToken)
        {
            using var bytes = new MemoryStream();
            await audio.CopyToAsync(bytes, cancellationToken);
            return bytes.ToArray();
        }
    }
}
