using System.IO.Pipelines;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using DotCraft.Agents;

namespace DotCraft.Tests.Agents;

/// <summary>An in-process Responses WebSocket backend that scripts replies to each request frame.</summary>
internal sealed class FakeResponsesWebSocketServer : IChatGptResponsesWebSocketConnector, IAsyncDisposable
{
    private readonly List<FakeServerConnection> _connections = [];
    private int _responseCounter;

    public List<IReadOnlyList<KeyValuePair<string, string>>> Handshakes { get; } = [];

    /// <summary>Returns a rejected status for a handshake index, or null to accept it.</summary>
    public Func<int, int?> RejectHandshake { get; set; } = _ => null;

    public Func<int, Exception?> FailHandshake { get; set; } = _ => null;

    public bool FailSend { get; set; }

    public IReadOnlyDictionary<string, string> HandshakeResponseHeaders { get; set; } =
        new Dictionary<string, string>();

    /// <summary>Answers one request frame; the default completes it with one assistant message.</summary>
    public Func<FakeServerConnection, JsonObject, Task> Respond { get; set; } = RespondWithMessageAsync;

    public IReadOnlyList<FakeServerConnection> Connections
    {
        get
        {
            lock (_connections)
                return [.. _connections];
        }
    }

    public List<JsonObject> Frames => Connections.SelectMany(static connection => connection.Frames).ToList();

    public string NextResponseId() => "resp_" + Interlocked.Increment(ref _responseCounter);

    public Task<ChatGptResponsesWebSocketHandshake> ConnectAsync(
        Uri uri,
        IReadOnlyList<KeyValuePair<string, string>> headers,
        string? subProtocol,
        CancellationToken cancellationToken)
    {
        var index = Handshakes.Count;
        Handshakes.Add([.. headers]);
        if (FailHandshake(index) is { } failure)
            throw failure;
        if (RejectHandshake(index) is { } status)
            return Task.FromResult(new ChatGptResponsesWebSocketHandshake(null, status, HandshakeResponseHeaders));

        var toServer = new Pipe();
        var toClient = new Pipe();
        var client = WebSocket.CreateFromStream(
            new DuplexStream(toClient.Reader.AsStream(), toServer.Writer.AsStream(), FailSend),
            new WebSocketCreationOptions { IsServer = false, KeepAliveInterval = TimeSpan.Zero });
        var server = WebSocket.CreateFromStream(
            new DuplexStream(toServer.Reader.AsStream(), toClient.Writer.AsStream()),
            new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = TimeSpan.Zero });
        var connection = new FakeServerConnection(this, server);
        lock (_connections)
            _connections.Add(connection);
        connection.Start();
        return Task.FromResult(new ChatGptResponsesWebSocketHandshake(client, 101, HandshakeResponseHeaders));
    }

    public static async Task RespondWithMessageAsync(FakeServerConnection connection, JsonObject frame)
    {
        if (frame["type"]?.GetValue<string>() != "response.create")
            return;
        var responseId = connection.Server.NextResponseId();
        await connection.SendAsync(Created(responseId));
        await connection.SendAsync(Delta("ok"));
        await connection.SendAsync(ItemDone(MessageItem(responseId)));
        await connection.SendAsync(Completed(responseId, MessageItem(responseId)));
    }

    public static JsonObject MessageItem(string responseId) => new()
    {
        ["id"] = "msg_" + responseId,
        ["type"] = "message",
        ["status"] = "completed",
        ["role"] = "assistant",
        ["content"] = new JsonArray(new JsonObject
        {
            ["type"] = "output_text",
            ["text"] = "ok",
            ["annotations"] = new JsonArray()
        })
    };

    public static JsonObject Created(string responseId) => new()
    {
        ["type"] = "response.created",
        ["sequence_number"] = 0,
        ["response"] = Response(responseId, "in_progress", [])
    };

    public static JsonObject Delta(string text) => new()
    {
        ["type"] = "response.output_text.delta",
        ["item_id"] = "msg_delta",
        ["output_index"] = 0,
        ["content_index"] = 0,
        ["delta"] = text,
        ["sequence_number"] = 1
    };

    public static JsonObject ItemDone(JsonObject item) => new()
    {
        ["type"] = "response.output_item.done",
        ["output_index"] = 0,
        ["sequence_number"] = 2,
        ["item"] = item
    };

    public static JsonObject Completed(string responseId, params JsonObject[] output) => new()
    {
        ["type"] = "response.completed",
        ["sequence_number"] = 3,
        ["response"] = Response(responseId, "completed", output)
    };

    private static JsonObject Response(string responseId, string status, JsonObject[] output) => new()
    {
        ["id"] = responseId,
        ["object"] = "response",
        ["created_at"] = 1778544000,
        ["status"] = status,
        ["model"] = "gpt-test",
        ["output"] = new JsonArray([.. output.Select(static item => (JsonNode)item.DeepClone())]),
        ["usage"] = new JsonObject
        {
            ["input_tokens"] = 1,
            ["output_tokens"] = 1,
            ["total_tokens"] = 2
        }
    };

    public async ValueTask DisposeAsync()
    {
        foreach (var connection in Connections)
            await connection.DisposeAsync();
    }

    private sealed class DuplexStream(Stream read, Stream write, bool failSend = false) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() => write.Flush();
        public override Task FlushAsync(CancellationToken cancellationToken) => write.FlushAsync(cancellationToken);
        public override int Read(byte[] buffer, int offset, int count) => read.Read(buffer, offset, count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            read.ReadAsync(buffer, cancellationToken);
        public override void Write(byte[] buffer, int offset, int count) => write.Write(buffer, offset, count);
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default) =>
            failSend ? ValueTask.FromException(new IOException("Failed send")) : write.WriteAsync(buffer, cancellationToken);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                read.Dispose();
                write.Dispose();
            }

            base.Dispose(disposing);
        }
    }
}

internal sealed class FakeServerConnection(FakeResponsesWebSocketServer server, WebSocket socket) : IAsyncDisposable
{
    private readonly List<JsonObject> _frames = [];
    private readonly Channel<JsonObject> _received = Channel.CreateUnbounded<JsonObject>();
    private readonly CancellationTokenSource _stop = new();
    private Task? _loop;

    public FakeResponsesWebSocketServer Server { get; } = server;

    public WebSocket Socket { get; } = socket;

    public List<JsonObject> Frames
    {
        get
        {
            lock (_frames)
                return [.. _frames];
        }
    }

    public ChannelReader<JsonObject> Received => _received.Reader;

    public void Start() => _loop = Task.Run(LoopAsync);

    public Task SendAsync(JsonNode payload) => SendTextAsync(payload.ToJsonString());

    public Task SendTextAsync(string text) =>
        Socket.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, CancellationToken.None);

    public Task CloseAsync(WebSocketCloseStatus status) =>
        Socket.CloseOutputAsync(status, null, CancellationToken.None);

    private async Task LoopAsync()
    {
        var buffer = new byte[8192];
        try
        {
            while (!_stop.IsCancellationRequested)
            {
                using var message = new MemoryStream();
                WebSocketReceiveResult result;
                do
                {
                    result = await Socket.ReceiveAsync(buffer, _stop.Token);
                    message.Write(buffer, 0, result.Count);
                }
                while (!result.EndOfMessage);
                if (result.MessageType == WebSocketMessageType.Close)
                    return;

                var frame = JsonNode.Parse(message.ToArray())!.AsObject();
                lock (_frames)
                    _frames.Add(frame);
                _received.Writer.TryWrite(frame);
                await Server.Respond(this, frame);
            }
        }
        catch (Exception) when (_stop.IsCancellationRequested || Socket.State != WebSocketState.Open)
        {
        }
        finally
        {
            _received.Writer.TryComplete();
        }
    }

    public async ValueTask DisposeAsync()
    {
        _stop.Cancel();
        Socket.Abort();
        if (_loop is not null)
        {
            try
            {
                await _loop;
            }
            catch
            {
            }
        }

        Socket.Dispose();
    }
}
