using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal sealed class OpenAITranscriptionSession(
    IReadOnlyList<KeyValuePair<string, string>> headers,
    IChatGptResponsesWebSocketConnector connector,
    Stream audio,
    int sampleRate,
    CancellationToken cancellationToken) : SpeechSocketSession(audio, cancellationToken)
{
    private const string Url = "wss://api.openai.com/v1/realtime?intent=transcription";
    private const string Model = "gpt-live-transcribe";
    private const int ApiSampleRate = 24_000;
    private const int BytesPerSecond = ApiSampleRate * sizeof(short);
    private const int SliceBytes = BytesPerSecond / 10;
    private const int PauseBytes = 3 * SliceBytes;

    // The model silently cuts a turn's transcript at about 512 tokens.
    private const int SplitAtPauseBytes = 30 * BytesPerSecond;
    private const int MaxTurnBytes = 60 * BytesPerSecond;

    private readonly Pcm16Resampler _resampler = new(sampleRate, ApiSampleRate);
    private readonly Dictionary<string, string> _live = new(StringComparer.Ordinal);
    private int _turnBytes;
    private double _turnEnergy;
    private int _quietBytes;
    private int _committedTurns;
    private int _completedTurns;
    private volatile bool _lastTurnCommitted;

    protected override TimeSpan FinishTimeout => TimeSpan.FromSeconds(30);

    protected override async Task<WebSocket> ConnectAsync(CancellationToken cancellationToken)
    {
        var handshake = await connector.ConnectAsync(new Uri(Url), headers, null, cancellationToken).ConfigureAwait(false);
        return handshake.Socket ?? throw new SpeechToTextException(handshake.StatusCode switch
        {
            401 or 403 => SpeechToTextFailure.AuthRequired,
            429 => SpeechToTextFailure.UsageLimit,
            _ => SpeechToTextFailure.Failed
        });
    }

    protected override Task StartAsync() => SendAsync(new
    {
        type = "session.update",
        session = new
        {
            type = "transcription",
            audio = new
            {
                input = new
                {
                    format = new { type = "audio/pcm", rate = ApiSampleRate },
                    transcription = new { model = Model },
                    turn_detection = (object?)null
                }
            }
        }
    });

    protected override SpeechToTextResponseUpdate? Handle(JsonElement message)
    {
        var id = ReadString(message, "item_id");
        switch (ReadString(message, "type"))
        {
            case "session.updated":
                BeginAudio();
                break;
            case "input_audio_buffer.committed" when id is not null:
            case "conversation.item.input_audio_transcription.delta" when id is not null:
                _live[id] = _live.GetValueOrDefault(id) + ReadString(message, "delta");
                return Update(SpeechToTextResponseUpdateKind.TextUpdating, id, _live[id]);
            case "conversation.item.input_audio_transcription.completed" when id is not null:
                _completedTurns++;
                Completed = _lastTurnCommitted && _completedTurns == _committedTurns;
                return Update(SpeechToTextResponseUpdateKind.TextUpdated, id, ReadString(message, "transcript") ?? string.Empty);
            case "conversation.item.input_audio_transcription.failed":
            case "error":
                throw new SpeechToTextException(ReadErrorCode(message) switch
                {
                    "invalid_api_key" => SpeechToTextFailure.AuthRequired,
                    "insufficient_quota" or "rate_limit_exceeded" => SpeechToTextFailure.UsageLimit,
                    _ => SpeechToTextFailure.Failed
                });
        }

        return null;
    }

    protected override async Task SendAudioAsync(ReadOnlyMemory<byte> pcm)
    {
        var converted = _resampler.Convert(pcm.Span);
        for (var offset = 0; offset < converted.Length; offset += SliceBytes)
        {
            await AppendAsync(converted.AsMemory(offset, Math.Min(SliceBytes, converted.Length - offset))).ConfigureAwait(false);
            if (_turnBytes >= MaxTurnBytes || _turnBytes >= SplitAtPauseBytes && _quietBytes >= PauseBytes)
                await CommitAsync().ConfigureAwait(false);
        }
    }

    protected override async Task EndAudioAsync()
    {
        await AppendAsync(_resampler.Finish()).ConfigureAwait(false);
        await AppendAsync(new byte[Math.Max(0, SliceBytes - _turnBytes)]).ConfigureAwait(false);
        await CommitAsync(last: true).ConfigureAwait(false);
    }

    private Task AppendAsync(ReadOnlyMemory<byte> pcm)
    {
        if (pcm.Length == 0)
            return Task.CompletedTask;
        double energy = 0;
        foreach (var sample in MemoryMarshal.Cast<byte, short>(pcm.Span))
            energy += sample * sample;
        _turnEnergy += energy;
        _turnBytes += pcm.Length;
        var quiet = energy / pcm.Length <= 0.04 * _turnEnergy / _turnBytes;
        _quietBytes = quiet ? _quietBytes + pcm.Length : 0;
        return SendAsync(new { type = "input_audio_buffer.append", audio = Convert.ToBase64String(pcm.Span) });
    }

    private Task CommitAsync(bool last = false)
    {
        _turnBytes = _quietBytes = 0;
        _turnEnergy = 0;
        _committedTurns++;
        _lastTurnCommitted = last;
        return SendAsync(new { type = "input_audio_buffer.commit" });
    }

    private static string? ReadErrorCode(JsonElement message) =>
        message.TryGetProperty("error", out var error) && error.ValueKind == JsonValueKind.Object ? ReadString(error, "code") : null;
}
