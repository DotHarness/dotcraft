using System.Buffers;
using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;

namespace DotCraft.Agents;

internal readonly record struct ChatGptResponsesWebSocketMessage(
    WebSocketMessageType Type,
    string? Text,
    WebSocketCloseStatus? CloseStatus = null,
    string? CloseDescription = null);

/// <summary>A receive pump runs for the socket's lifetime so a server close is observed while the connection is idle.</summary>
internal sealed class ChatGptResponsesWebSocketConnection : IAsyncDisposable
{
    internal const int FragmentBytes = 1024 * 1024;
    private const int ReceiveBufferBytes = 64 * 1024;

    private readonly WebSocket _socket;
    private readonly Channel<ChatGptResponsesWebSocketMessage> _inbound =
        Channel.CreateUnbounded<ChatGptResponsesWebSocketMessage>(new UnboundedChannelOptions
        {
            SingleReader = true,
            SingleWriter = true
        });
    private readonly SemaphoreSlim _sendGate = new(1, 1);
    private readonly CancellationTokenSource _lifetime = new();
    private readonly Task _pump;
    private int _disposed;

    public ChatGptResponsesWebSocketConnection(
        WebSocket socket,
        long? maxMessageBytes,
        DateTimeOffset lastUsedAt)
    {
        _socket = socket;
        MaxMessageBytes = maxMessageBytes;
        LastUsedAt = lastUsedAt;
        using (ExecutionContext.SuppressFlow())
            _pump = Task.Run(PumpAsync);
    }

    public long? MaxMessageBytes { get; }

    public DateTimeOffset LastUsedAt { get; set; }

    public ChatGptResponsesWebSocketContinuation? Continuation { get; set; }

    public bool IsAlive =>
        Volatile.Read(ref _disposed) == 0
        && _socket.State == WebSocketState.Open
        && !_inbound.Reader.Completion.IsCompleted;

    public bool DiscardStaleMessages()
    {
        while (_inbound.Reader.TryRead(out var message))
        {
            if (message.Type == WebSocketMessageType.Close)
                return false;
        }

        return IsAlive;
    }

    public async Task SendTextAsync(ReadOnlyMemory<byte> utf8, CancellationToken cancellationToken)
    {
        await _sendGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            for (var offset = 0; offset < utf8.Length; offset += FragmentBytes)
            {
                var length = Math.Min(FragmentBytes, utf8.Length - offset);
                await _socket.SendAsync(
                        utf8.Slice(offset, length),
                        WebSocketMessageType.Text,
                        offset + length == utf8.Length,
                        cancellationToken)
                    .ConfigureAwait(false);
            }
        }
        finally
        {
            _sendGate.Release();
        }
    }

    public async ValueTask<ChatGptResponsesWebSocketMessage> ReceiveAsync(CancellationToken cancellationToken)
    {
        try
        {
            return await _inbound.Reader.ReadAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (ChannelClosedException ex)
        {
            throw new IOException("Responses WebSocket closed.", ex.InnerException ?? ex);
        }
    }

    private async Task PumpAsync()
    {
        var buffer = ArrayPool<byte>.Shared.Rent(ReceiveBufferBytes);
        var message = new ArrayBufferWriter<byte>(ReceiveBufferBytes);
        Exception? failure = null;
        try
        {
            while (true)
            {
                message.Clear();
                ValueWebSocketReceiveResult result;
                do
                {
                    result = await _socket.ReceiveAsync(buffer.AsMemory(), _lifetime.Token).ConfigureAwait(false);
                    if (result.MessageType != WebSocketMessageType.Close)
                        message.Write(buffer.AsSpan(0, result.Count));
                }
                while (!result.EndOfMessage && result.MessageType != WebSocketMessageType.Close);

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    _inbound.Writer.TryWrite(new ChatGptResponsesWebSocketMessage(
                        WebSocketMessageType.Close,
                        null,
                        _socket.CloseStatus,
                        _socket.CloseStatusDescription));
                    return;
                }

                _inbound.Writer.TryWrite(new ChatGptResponsesWebSocketMessage(
                    result.MessageType,
                    result.MessageType == WebSocketMessageType.Text
                        ? Encoding.UTF8.GetString(message.WrittenSpan)
                        : null));
            }
        }
        catch (Exception ex)
        {
            failure = ex;
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
            _inbound.Writer.TryComplete(failure);
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
            return;

        if (_socket.State == WebSocketState.Open)
        {
            try
            {
                using var close = new CancellationTokenSource(TimeSpan.FromSeconds(1));
                await _socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, null, close.Token)
                    .ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is WebSocketException or IOException or OperationCanceledException)
            {
            }
        }

        _lifetime.Cancel();
        _socket.Abort();
        await _pump.ConfigureAwait(false);

        _socket.Dispose();
        _lifetime.Dispose();
        _sendGate.Dispose();
    }
}
