using System.Globalization;
using System.Net.WebSockets;
using System.Text.Json;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal sealed class GoogleTranscriptionSession(
    Func<Uri, CancellationToken, Task<WebSocket>> connect,
    IReadOnlyList<string> languages,
    Stream audio,
    int sampleRate,
    CancellationToken cancellationToken) : SpeechSocketSession(audio, cancellationToken)
{
    private const string Url =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
    private const string Model = "models/gemini-transcribe-live-1";
    private const int ApiSampleRate = 16_000;
    private const int BytesPerSecond = ApiSampleRate * sizeof(short);
    private const int SliceBytes = BytesPerSecond / 10;

    private readonly Pcm16Resampler _resampler = new(sampleRate, ApiSampleRate);
    private int _segment;
    private long _sentBytes;
    private bool _awaitingFinal;
    private bool _turnEnded;

    protected override TimeSpan FinishTimeout => TimeSpan.FromSeconds(30);

    protected override Task<WebSocket> ConnectAsync(CancellationToken cancellationToken) => connect(new Uri(Url), cancellationToken);

    protected override Task StartAsync() => SendAsync(new
    {
        setup = new
        {
            model = Model,
            generationConfig = new { responseModalities = new[] { "TEXT" } },
            realtimeInputConfig = new { automaticActivityDetection = new { disabled = true } },
            inputAudioTranscription = new { languageCodes = languages }
        }
    });

    protected override SpeechToTextResponseUpdate? Handle(JsonElement message)
    {
        if (message.TryGetProperty("setupComplete", out _))
            BeginAudio();
        message.TryGetProperty("serverContent", out var content);
        SpeechToTextResponseUpdate? update = null;
        if (TryReadText(content, "inputTranscription", out var final))
        {
            _awaitingFinal = false;
            update = Update(SpeechToTextResponseUpdateKind.TextUpdated, $"{_segment++}", final);
        }
        else if (TryReadText(content, "interimInputTranscription", out var interim))
        {
            _awaitingFinal = true;
            update = Update(SpeechToTextResponseUpdateKind.TextUpdating, $"{_segment}", interim);
        }

        if (message.TryGetProperty("voiceActivity", out var activity) && ReadString(activity, "type") == "ACTIVITY_END")
        {
            // The server can end a long turn by itself and ignore the audio after it.
            if (!AudioEnded || ReadSeconds(activity, "audioOffset") < _sentBytes / (double)BytesPerSecond - 0.1)
                throw new SpeechToTextException(SpeechToTextFailure.Failed);
            _turnEnded = true;
        }

        Completed = _turnEnded && !_awaitingFinal;
        return update;
    }

    // A quota close also follows audio sent too fast, so it must not report a used-up quota.
    protected override SpeechToTextFailure ReadCloseFailure(string? reason) =>
        reason is not null
        && (reason.Contains("API key", StringComparison.OrdinalIgnoreCase) || reason.Contains("permission", StringComparison.OrdinalIgnoreCase))
            ? SpeechToTextFailure.AuthRequired
            : SpeechToTextFailure.Network;

    protected override async Task SendAudioAsync(ReadOnlyMemory<byte> pcm)
    {
        var converted = _resampler.Convert(pcm.Span);
        for (var offset = 0; offset < converted.Length; offset += SliceBytes)
            await AppendAsync(converted.AsMemory(offset, Math.Min(SliceBytes, converted.Length - offset))).ConfigureAwait(false);
    }

    protected override async Task EndAudioAsync()
    {
        await AppendAsync(_resampler.Finish()).ConfigureAwait(false);
        await SendInputAsync(new { activityEnd = new { } }).ConfigureAwait(false);
    }

    private async Task AppendAsync(ReadOnlyMemory<byte> pcm)
    {
        if (pcm.Length == 0)
            return;
        if (_sentBytes == 0)
            await SendInputAsync(new { activityStart = new { } }).ConfigureAwait(false);
        await SendInputAsync(new { audio = new { data = pcm, mimeType = "audio/pcm;rate=16000" } }).ConfigureAwait(false);
        _sentBytes += pcm.Length;
    }

    private Task SendInputAsync(object realtimeInput) => SendAsync(new { realtimeInput });

    private static double ReadSeconds(JsonElement element, string name) =>
        double.TryParse(ReadString(element, name)?.TrimEnd('s'), NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) ? seconds : 0;

    private static bool TryReadText(JsonElement content, string name, out string text)
    {
        text = string.Empty;
        if (content.ValueKind != JsonValueKind.Object || !content.TryGetProperty(name, out var transcription))
            return false;
        text = ReadString(transcription, "text") ?? string.Empty;
        return true;
    }
}
