using System.Net.WebSockets;
using System.Text.Json;
using DotCraft.Auth.OpenAI;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal sealed class ChatGptDictationSession : IAsyncDisposable
{
    private const string SubProtocol = "chatgpt-dictation";
    private const int AudioFrameBytes = 16 * 1024;
    private static readonly TimeSpan StartTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan CloseTimeout = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan TailSilence = TimeSpan.FromMilliseconds(250);

    private readonly ChatGptSpeechAccount _account;
    private readonly IChatGptResponsesWebSocketConnector _connector;
    private readonly Stream _audio;
    private readonly int _sampleRate;
    private readonly CancellationToken _callerToken;
    private readonly CancellationTokenSource _stop;
    private readonly Dictionary<string, Utterance> _utterances = new(StringComparer.Ordinal);
    private readonly byte[] _receiveBuffer = new byte[16 * 1024];
    private IDisposable? _accountWatch;
    private WebSocket? _socket;
    private Task? _pump;
    private SpeechToTextException? _failure;
    private volatile bool _closeSent;
    private bool _completed;

    public ChatGptDictationSession(
        ChatGptSpeechAccount account,
        IChatGptResponsesWebSocketConnector connector,
        Stream audio,
        int sampleRate,
        CancellationToken cancellationToken)
    {
        _account = account;
        _connector = connector;
        _audio = audio;
        _sampleRate = sampleRate;
        _callerToken = cancellationToken;
        _stop = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    }

    public Task OpenAsync() => GuardAsync(async () =>
    {
        _stop.CancelAfter(StartTimeout);
        _socket = await ConnectAsync().ConfigureAwait(false);
        _accountWatch = _account.Watch(() => Fail(new SpeechToTextException(SpeechToTextFailure.AuthRequired)));
        await SendAsync(new
        {
            type = "session.start",
            client_capabilities = new[] { "server_stop_requested" },
            config = new
            {
                input_audio_format = "pcm16",
                sample_rate_hz = _sampleRate,
                num_channels = 1,
                max_buffer_size_bytes = 4_194_304,
                max_utterance_duration_ms = 30_000,
                session_ttl_ms = 300_000,
                provider_mode = "streaming_sse",
                transcript_delivery_mode = "segment",
                vad = new { type = "server_vad", threshold = 0.5, prefix_padding_ms = 300, silence_duration_ms = 500 }
            }
        }).ConfigureAwait(false);
        return true;
    });

    /// <summary>Returns the next update, or null once the server has closed the finished session.</summary>
    public Task<SpeechToTextResponseUpdate?> ReadAsync() => GuardAsync(async () =>
    {
        while (!_completed)
        {
            using var message = await ReceiveAsync().ConfigureAwait(false);
            if (Handle(message.RootElement) is { } update)
                return update;
        }

        return null;
    });

    public async ValueTask DisposeAsync()
    {
        _accountWatch?.Dispose();
        await _stop.CancelAsync().ConfigureAwait(false);
        if (_pump is not null)
            await _pump.ConfigureAwait(false);
        _socket?.Dispose();
        _stop.Dispose();
    }

    private async Task<WebSocket> ConnectAsync()
    {
        for (var refresh = false; ; refresh = true)
        {
            var headers = await _account.CreateHeadersAsync(refresh, _stop.Token).ConfigureAwait(false);
            var handshake = await _connector.ConnectAsync(
                new Uri(OpenAIAuthConstants.ChatGptDictationUrl), headers, SubProtocol, _stop.Token).ConfigureAwait(false);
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

    private SpeechToTextResponseUpdate? Handle(JsonElement message)
    {
        var id = ReadString(message, "utterance_id");
        var added = id is not null && _utterances.TryAdd(id, new Utterance());
        switch (ReadString(message, "type"))
        {
            case "session.started" when _pump is null:
                _stop.CancelAfter(Timeout.InfiniteTimeSpan);
                _pump = Task.Run(PumpAudioAsync);
                break;
            case "session.stop_requested" when !_closeSent:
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
                if (!_closeSent || _utterances.Values.Any(static utterance => utterance.IsUnfinished))
                    throw new SpeechToTextException(SpeechToTextFailure.Failed);
                if (!_account.IsCurrent)
                    throw new SpeechToTextException(SpeechToTextFailure.AuthRequired);
                _completed = true;
                break;
            case "session.error" when message.TryGetProperty("fatal", out var fatal) && fatal.ValueKind == JsonValueKind.True:
            case "transcript.failed":
                throw new SpeechToTextException(SpeechToTextFailure.Failed);
        }

        // An empty update fixes the utterance's place before its text arrives.
        return added ? Update(SpeechToTextResponseUpdateKind.TextUpdating, id!, string.Empty) : null;
    }

    private async Task PumpAudioAsync()
    {
        try
        {
            var buffer = new byte[AudioFrameBytes];
            var sent = false;
            while (await _audio.ReadAsync(buffer, _stop.Token).ConfigureAwait(false) is > 0 and var read)
            {
                await SendAudioAsync(buffer.AsMemory(0, read)).ConfigureAwait(false);
                sent = true;
            }

            if (sent)
                await SendAudioAsync(new byte[(int)(_sampleRate * TailSilence.TotalSeconds) * sizeof(short)]).ConfigureAwait(false);
            _closeSent = true;
            _stop.CancelAfter(CloseTimeout);
            await SendAsync(new { type = "session.close" }).ConfigureAwait(false);
        }
        catch (Exception exception)
        {
            Fail(exception as SpeechToTextException ?? new SpeechToTextException(SpeechToTextFailure.Network, exception));
        }
    }

    private Task SendAudioAsync(ReadOnlyMemory<byte> pcm) =>
        SendAsync(new { type = "audio.append", audio = Convert.ToBase64String(pcm.Span) });

    private Task SendAsync<T>(T message) =>
        _socket!.SendAsync(JsonSerializer.SerializeToUtf8Bytes(message), WebSocketMessageType.Text, true, _stop.Token);

    private async Task<JsonDocument> ReceiveAsync()
    {
        using var message = new MemoryStream();
        while (true)
        {
            var result = await _socket!.ReceiveAsync(_receiveBuffer, _stop.Token).ConfigureAwait(false);
            if (result.MessageType == WebSocketMessageType.Close)
                throw new SpeechToTextException(SpeechToTextFailure.Network);
            message.Write(_receiveBuffer, 0, result.Count);
            if (result.EndOfMessage)
                return JsonDocument.Parse(message.GetBuffer().AsMemory(0, (int)message.Length));
        }
    }

    private void Fail(SpeechToTextException failure)
    {
        Interlocked.CompareExchange(ref _failure, failure, null);
        _stop.Cancel();
    }

    private async Task<T> GuardAsync<T>(Func<Task<T>> action)
    {
        try
        {
            return await action().ConfigureAwait(false);
        }
        catch (Exception exception)
        {
            _callerToken.ThrowIfCancellationRequested();
            throw _failure ?? exception as SpeechToTextException ?? new SpeechToTextException(
                exception is JsonException or InvalidOperationException ? SpeechToTextFailure.Failed : SpeechToTextFailure.Network,
                exception);
        }
    }

    private static SpeechToTextResponseUpdate Update(SpeechToTextResponseUpdateKind kind, string id, string text) =>
        new(text) { Kind = kind, ResponseId = id };

    private static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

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
