using System.Net.WebSockets;

namespace DotCraft.Agents;

/// <summary>Presents a Responses WebSocket response as the SSE body the HTTP Responses readers consume.</summary>
internal sealed class ChatGptResponsesWebSocketResponseStream(
    ChatGptResponsesWebSocketExchange exchange,
    ChatGptResponsesWebSocketEvent firstEvent) : Stream
{
    private ChatGptResponsesWebSocketEvent? _next = firstEvent;
    private byte[] _pending = [];
    private int _offset;
    private bool _ended;
    private int _disposed;

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
        while (_offset >= _pending.Length)
        {
            if (_ended)
                return 0;
            await FillAsync(cancellationToken).ConfigureAwait(false);
        }

        var count = Math.Min(buffer.Length, _pending.Length - _offset);
        _pending.AsMemory(_offset, count).CopyTo(buffer);
        _offset += count;
        return count;
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
        ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

    public override int Read(byte[] buffer, int offset, int count) =>
        ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

    private async Task FillAsync(CancellationToken cancellationToken)
    {
        ChatGptResponsesWebSocketEvent @event;
        if (_next is { } next)
        {
            _next = null;
            @event = next;
        }
        else
        {
            try
            {
                @event = await exchange.NextAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (IOException)
            {
                _ended = true;
                exchange.Abort();
                throw;
            }
        }

        switch (@event.Kind)
        {
            case ChatGptResponsesWebSocketEventKind.Forward:
                _pending = ChatGptResponsesWebSocketEvents.ToSse(@event);
                _offset = 0;
                if (@event.IsTerminal)
                {
                    _ended = true;
                    exchange.Finish(@event);
                }

                return;
            case ChatGptResponsesWebSocketEventKind.WrappedError:
                throw Fail($"Responses WebSocket error{FormatStatus(@event.Status)}: {@event.ErrorCode ?? "unknown"}.");
            case ChatGptResponsesWebSocketEventKind.Closed:
                throw Fail(@event.CloseStatus == WebSocketCloseStatus.MessageTooBig
                    ? "Responses WebSocket closed: message too large."
                    : "Responses WebSocket closed by server before response.completed.");
            default:
                throw Fail("Responses WebSocket sent an unexpected binary frame.");
        }
    }

    private IOException Fail(string message)
    {
        _ended = true;
        exchange.Abort();
        return new IOException(message);
    }

    private static string FormatStatus(int? status) => status is { } value ? $" {value}" : string.Empty;

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref _disposed, 1) == 0 && !_ended)
            exchange.Abandon();
        base.Dispose(disposing);
    }

    public override void Flush()
    {
    }

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
