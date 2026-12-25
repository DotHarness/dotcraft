using System.Net.WebSockets;
using System.Text.Json;
using DotCraft.Auth.OpenAI;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal sealed class ChatGptDictationSession(
    ChatGptSpeechAccount account,
    IChatGptResponsesWebSocketConnector connector,
    Stream audio,
    int sampleRate,
    CancellationToken cancellationToken) : SpeechSocketSession(audio, cancellationToken)
{
    private const string SubProtocol = "chatgpt-dictation";
    private static readonly TimeSpan TailSilence = TimeSpan.FromMilliseconds(250);

    private readonly Dictionary<string, Utterance> _utterances = new(StringComparer.Ordinal);
    private IDisposable? _accountWatch;
    private bool _audioSent;

    protected override TimeSpan FinishTimeout => TimeSpan.FromSeconds(8);

    public override ValueTask DisposeAsync()
    {
        _accountWatch?.Dispose();
        return base.DisposeAsync();
    }

    protected override async Task<WebSocket> ConnectAsync(CancellationToken cancellationToken)
    {
        for (var refresh = false; ; refresh = true)
        {
            var headers = await account.CreateHeadersAsync(refresh, cancellationToken).ConfigureAwait(false);
            var handshake = await connector.ConnectAsync(
                new Uri(OpenAIAuthConstants.ChatGptDictationUrl), headers, SubProtocol, cancellationToken).ConfigureAwait(false);
            if (handshake.Socket is { } socket)
                return socket;
            if (handshake.StatusCode == 429)
                throw new SpeechToTextException(SpeechToTextFailure.UsageLimit);
            if (handshake.StatusCode is not (401 or 403) || handshake.ResponseHeaders.ContainsKey("cf-mitigated"))
                throw new SpeechToTextException(SpeechToTextFailure.Failed);
            if (refresh)
                throw new SpeechToTextException(SpeechToTextFailure.AuthRequired);
        }
    }

    protected override Task StartAsync()
    {
        _accountWatch = account.Watch(() => Fail(new SpeechToTextException(SpeechToTextFailure.AuthRequired)));
        return SendAsync(new
        {
            type = "session.start",
            client_capabilities = new[] { "server_stop_requested" },
            config = new
            {
                input_audio_format = "pcm16",
                sample_rate_hz = sampleRate,
                num_channels = 1,
                max_buffer_size_bytes = 4_194_304,
                max_utterance_duration_ms = 30_000,
                session_ttl_ms = 300_000,
                provider_mode = "streaming_sse",
                transcript_delivery_mode = "segment",
                vad = new { type = "server_vad", threshold = 0.5, prefix_padding_ms = 300, silence_duration_ms = 500 }
            }
        });
    }

    protected override SpeechToTextResponseUpdate? Handle(JsonElement message)
    {
        var id = ReadString(message, "utterance_id");
        var added = id is not null && _utterances.TryAdd(id, new Utterance());
        switch (ReadString(message, "type"))
        {
            case "session.started":
                BeginAudio();
                break;
            case "session.stop_requested" when !AudioEnded:
                return new SpeechToTextResponseUpdate { Kind = ProviderSpeechToText.StopRequested };
            case "transcript.segment":
                if (id is not null && ReadString(message, "text") is { } segment && ReadRevision(message) is { } segmentRevision
                    && _utterances[id].TryUpdate(segmentRevision))
                    return Update(SpeechToTextResponseUpdateKind.TextUpdating, id, segment);
                break;
            case "transcript.final":
                if (id is null || ReadString(message, "text") is not { } final || ReadRevision(message) is not { } finalRevision)
                    throw new SpeechToTextException(SpeechToTextFailure.Failed);
                if (_utterances[id].TryFinish(finalRevision))
                    return Update(SpeechToTextResponseUpdateKind.TextUpdated, id, final);
                break;
            case "session.updated"
                when message.TryGetProperty("session", out var session) && ReadString(session, "status") == "closed":
                if (!AudioEnded || _utterances.Values.Any(static utterance => utterance.IsUnfinished))
                    throw new SpeechToTextException(SpeechToTextFailure.Failed);
                if (!account.IsCurrent)
                    throw new SpeechToTextException(SpeechToTextFailure.AuthRequired);
                Completed = true;
                break;
            case "session.error" when message.TryGetProperty("fatal", out var fatal) && fatal.ValueKind == JsonValueKind.True:
            case "transcript.failed":
                throw new SpeechToTextException(SpeechToTextFailure.Failed);
        }

        // An empty update fixes the utterance's place before its text arrives.
        return added ? Update(SpeechToTextResponseUpdateKind.TextUpdating, id!, string.Empty) : null;
    }

    protected override Task SendAudioAsync(ReadOnlyMemory<byte> pcm)
    {
        _audioSent = true;
        return SendAsync(new { type = "audio.append", audio = Convert.ToBase64String(pcm.Span) });
    }

    protected override async Task EndAudioAsync()
    {
        if (_audioSent)
            await SendAudioAsync(new byte[(int)(sampleRate * TailSilence.TotalSeconds) * sizeof(short)]).ConfigureAwait(false);
        await SendAsync(new { type = "session.close" }).ConfigureAwait(false);
    }

    private static double? ReadRevision(JsonElement message) =>
        message.TryGetProperty("revision", out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : null;

    private sealed class Utterance
    {
        private double _segment = -1;
        private double _final = -1;

        public bool IsUnfinished => _segment >= 0 && _final < 0;

        public bool TryUpdate(double revision)
        {
            if (_final >= 0 || revision < _segment)
                return false;
            _segment = revision;
            return true;
        }

        public bool TryFinish(double revision)
        {
            if (revision < _final)
                return false;
            _final = revision;
            return true;
        }
    }
}
