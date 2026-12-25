using System.Net;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Persistence;
using DotCraft.Sessions;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed partial class StreamRetryingChatClientTests
{
    [Theory]
    [InlineData(426, "upgrade_required", "session_fallback")]
    [InlineData(503, "retries_exhausted", "cooldown")]
    public async Task TransportTrace_DistinguishesResendFromLaterDirectHttp(
        int rejection, string reason, string directReason)
    {
        var directory = Directory.CreateTempSubdirectory();
        try
        {
            using var database = new WorkspaceStateDatabase(directory.FullName);
            var store = new TraceStore(database, 5000, synchronousPersist: true);
            store.BindThreadMainSession("parent");
            store.BindChildSession("child", "parent", "parent");
            var collector = new TraceCollector(store);
            var identity = new ProviderConversationIdentity(
                "child", "parent", "parent", null, "turn-a", "window", ProviderRequestKind.Turn, 0, "test", null);
            using var context = ProviderRequestContextScope.Push(new(identity, Diagnostics: collector));
            using var retries = ModelStreamRetryRuntimeScope.Set(new ModelStreamRetryRuntimeContext
            {
                NotifyRetry = _ => { },
                NotifyAttemptCompleted = diagnostic => collector.RecordStreamAttemptDiagnostic("child", diagnostic)
            });

            var endpoint = new RejectUpgrade(rejection);
            await using var pool = new ChatGptResponsesWebSocketPool();
            using var http = new HttpClient(new ChatGptResponsesWebSocketHandler(endpoint, pool, endpoint));
            http.DefaultRequestHeaders.Add("session-id", "private-route");
            async IAsyncEnumerable<ChatResponseUpdate> Sample()
            {
                using var body = new StringContent("""{"stream":true,"input":"private-prompt"}""");
                using var response = await http.PostAsync("https://example.test/responses", body);
                response.EnsureSuccessStatusCode();
                yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
            }

            using var client = new StreamRetryingChatClient(new SequenceChatClient(_ => Sample()), Options(1));
            for (var request = 1; request <= 2; request++)
            {
                using var index = PromptCacheRequestShapeTraceScope.UseRequestIndex(request);
                await CollectAsync(client.GetStreamingResponseAsync([new ChatMessage(ChatRole.User, "hi")]));
            }

            string[] expected = rejection == 503
                ? ["websocket", "websocket", "http", "http", "http"]
                : ["websocket", "http", "http", "http"];
            Assert.Equal(expected, endpoint.Sends);
            var reader = new TraceStore(database, 5000, synchronousPersist: true);
            Assert.Empty(reader.GetEvents("parent"));
            var events = reader.GetEvents("child");
            Assert.All(events, item =>
            {
                Assert.Equal(TraceEventType.ProviderResponseDiagnostic, item.Type);
                Assert.DoesNotContain("private-", item.MetadataJson);
            });
            var metadata = events.Select(item => JsonSerializer.Deserialize<JsonElement>(item.MetadataJson!)).ToArray();
            var handshakes = metadata.Where(m => m.GetProperty("eventType").GetString() == "openai.responses.websocket").ToArray();
            Assert.Equal(rejection == 503 ? 2 : 1, handshakes.Length);
            Assert.All(handshakes, (handshake, index) =>
            {
                Assert.Equal(rejection, handshake.GetProperty("handshakeStatus").GetInt32());
                Assert.False(handshake.TryGetProperty("frameBytes", out _));
                Assert.Equal(1, handshake.GetProperty("requestIndex").GetInt32());
                Assert.Equal(index + 1, handshake.GetProperty("attemptNumber").GetInt32());
            });
            Assert.All(metadata, m => Assert.Equal("turn-a", m.GetProperty("turnId").GetString()));

            var attempts = metadata.Where(m => m.GetProperty("eventType").GetString() == "stream_attempt").ToArray();
            if (rejection == 503)
            {
                Assert.Equal("websocket", attempts[1].GetProperty("transport").GetString());
                Assert.Equal("transport_fallback", attempts[1].GetProperty("retryDecision").GetString());
            }
            var sends = attempts.Where(m => m.GetProperty("transport").GetString() == "http").ToArray();
            Assert.Equal([1, 1, 2], sends.Select(m => m.GetProperty("requestIndex").GetInt32()));
            Assert.Equal("scheduled", sends[0].GetProperty("retryDecision").GetString());
            Assert.Equal("websocket", sends[0].GetProperty("fallbackFrom").GetString());
            Assert.Equal(reason, sends[0].GetProperty("reason").GetString());
            Assert.All(sends.Skip(1), send => Assert.Null(send.GetProperty("fallbackFrom").GetString()));
            Assert.Equal(directReason, sends[2].GetProperty("reason").GetString());
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    private sealed class RejectUpgrade(int status) : HttpMessageHandler, IChatGptResponsesWebSocketConnector
    {
        public List<string> Sends { get; } = [];

        public Task<ChatGptResponsesWebSocketHandshake> ConnectAsync(
            Uri uri, IReadOnlyList<KeyValuePair<string, string>> headers, string? subProtocol, CancellationToken cancellationToken)
        {
            Sends.Add("websocket");
            return Task.FromResult(new ChatGptResponsesWebSocketHandshake(null, status, new Dictionary<string, string>()));
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var result = Sends.Contains("http") ? HttpStatusCode.OK : HttpStatusCode.ServiceUnavailable;
            Sends.Add("http");
            return Task.FromResult(new HttpResponseMessage(result));
        }
    }
}
