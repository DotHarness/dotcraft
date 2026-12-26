using System.Net.WebSockets;
using System.Text.Json;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal abstract class SpeechSocketSession : IAsyncDisposable
{
    private const int AudioFrameBytes = 16 * 1024;
    private static readonly TimeSpan StartTimeout = TimeSpan.FromSeconds(10);

    private readonly Stream _audio;
    private readonly CancellationToken _callerToken;
    private readonly CancellationTokenSource _stop;
    private readonly byte[] _receiveBuffer = new byte[16 * 1024];
    private WebSocket? _socket;
    private Task? _pump;
    private SpeechToTextException? _failure;
    private volatile bool _audioEnded;

    protected SpeechSocketSession(Stream audio, CancellationToken cancellationToken)
    {
        _audio = audio;
        _callerToken = cancellationToken;
        _stop = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    }

    protected bool AudioEnded => _audioEnded;

    protected bool Completed { get; set; }

    protected abstract TimeSpan FinishTimeout { get; }

    public Task OpenAsync() => GuardAsync(async () =>
    {
        _stop.CancelAfter(StartTimeout);
        _socket = await ConnectAsync(_stop.Token).ConfigureAwait(false);
        await StartAsync().ConfigureAwait(false);
        return true;
    });

    public Task<SpeechToTextResponseUpdate?> ReadAsync() => GuardAsync(async () =>
    {
        while (!Completed)
        {
            using var message = await ReceiveAsync().ConfigureAwait(false);
            if (Handle(message.RootElement) is { } update)
                return update;
        }

        return null;
    });

    public virtual async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync().ConfigureAwait(false);
        if (_pump is not null)
            await _pump.ConfigureAwait(false);
        _socket?.Dispose();
        _stop.Dispose();
    }

    protected abstract Task<WebSocket> ConnectAsync(CancellationToken cancellationToken);

    protected abstract Task StartAsync();

    protected abstract SpeechToTextResponseUpdate? Handle(JsonElement message);

    protected abstract Task SendAudioAsync(ReadOnlyMemory<byte> pcm);

    protected abstract Task EndAudioAsync();

    protected virtual SpeechToTextFailure ReadCloseFailure(string? reason) => SpeechToTextFailure.Network;

    protected void BeginAudio()
    {
        if (_pump is not null)
            return;
        _stop.CancelAfter(Timeout.InfiniteTimeSpan);
        _pump = Task.Run(PumpAudioAsync);
    }

    protected Task SendAsync<T>(T message) =>
        _socket!.SendAsync(JsonSerializer.SerializeToUtf8Bytes(message), WebSocketMessageType.Text, true, _stop.Token);

    protected void Fail(SpeechToTextException failure)
    {
        Interlocked.CompareExchange(ref _failure, failure, null);
        _stop.Cancel();
    }

    protected static SpeechToTextResponseUpdate Update(SpeechToTextResponseUpdateKind kind, string id, string text) =>
        new(text) { Kind = kind, ResponseId = id };

    protected static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private async Task PumpAudioAsync()
    {
        try
        {
            var buffer = new byte[AudioFrameBytes];
            while (await _audio.ReadAsync(buffer, _stop.Token).ConfigureAwait(false) is > 0 and var read)
                await SendAudioAsync(buffer.AsMemory(0, read)).ConfigureAwait(false);
            _audioEnded = true;
            _stop.CancelAfter(FinishTimeout);
            await EndAudioAsync().ConfigureAwait(false);
        }
        catch (Exception exception)
        {
            Fail(exception as SpeechToTextException ?? new SpeechToTextException(SpeechToTextFailure.Network, exception));
        }
    }

    private async Task<JsonDocument> ReceiveAsync()
    {
        using var message = new MemoryStream();
        while (true)
        {
            var result = await _socket!.ReceiveAsync(_receiveBuffer, _stop.Token).ConfigureAwait(false);
            if (result.MessageType == WebSocketMessageType.Close)
                throw new SpeechToTextException(ReadCloseFailure(result.CloseStatusDescription));
            message.Write(_receiveBuffer, 0, result.Count);
            if (result.EndOfMessage)
                return JsonDocument.Parse(message.GetBuffer().AsMemory(0, (int)message.Length));
        }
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
}
