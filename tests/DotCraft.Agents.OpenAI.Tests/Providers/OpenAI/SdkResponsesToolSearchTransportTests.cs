using System.ClientModel;
using System.ClientModel.Primitives;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using OpenAI;
using OpenAI.Responses;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Agents;

public sealed class SdkResponsesToolSearchTransportTests
{
    private const string TextDelta = """
        data: {"type":"response.output_text.delta","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"hello","logprobs":[]}

        """;

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Response_stream_is_released_on_completion_or_early_exit(bool stopEarly)
    {
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(TextDelta + "\n"));
        using var http = new HttpClient(new SseHandler(stream));
        var transport = CreateTransport(http);
        var deltas = new List<string>();

        await foreach (var update in transport.CreateResponseStreamingAsync(Options(), CancellationToken.None))
        {
            deltas.Add(Assert.IsType<StreamingResponseOutputTextDeltaUpdate>(update).Delta);
            if (stopEarly)
                break;
        }

        Assert.Equal(["hello"], deltas);
        Assert.False(stream.CanRead);
    }

    [Fact]
    public async Task Cancelling_iteration_releases_the_response_stream()
    {
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(TextDelta + "\n"));
        using var http = new HttpClient(new SseHandler(stream));
        using var cancellation = new CancellationTokenSource();
        var transport = CreateTransport(http);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
        {
            await foreach (var update in transport.CreateResponseStreamingAsync(Options(), CancellationToken.None)
                               .WithCancellation(cancellation.Token))
            {
                Assert.IsType<StreamingResponseOutputTextDeltaUpdate>(update);
                cancellation.Cancel();
            }
        });

        Assert.False(stream.CanRead);
    }

    [Fact]
    public async Task A_malformed_event_releases_the_response_stream()
    {
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes("data: {\n\n"));
        using var http = new HttpClient(new SseHandler(stream));
        var transport = CreateTransport(http);

        await Assert.ThrowsAnyAsync<JsonException>(async () =>
        {
            await foreach (var _ in transport.CreateResponseStreamingAsync(Options(), CancellationToken.None)) { }
        });

        Assert.False(stream.CanRead);
    }

    [Theory]
    [InlineData(false, "Throttled.", null, ProviderFailureKind.RateLimitExceeded, null)]
    [InlineData(true, "Throttled.", null, ProviderFailureKind.ResponseTooManyFailedAttempts, null)]
    [InlineData(false, "Try again in 2s.", null, ProviderFailureKind.RateLimitExceeded, 2)]
    [InlineData(true, "Try again in 2s.", null, ProviderFailureKind.RateLimitExceeded, 2)]
    [InlineData(true, "Try again in 2s.", "0", ProviderFailureKind.RateLimitExceeded, 0)]
    public async Task Streamed429_ResolvesAdviceBeforeApplyingSubscriptionLimits(
        bool subscription, string message, string? retryAfter, ProviderFailureKind expected, int? seconds)
    {
        var runtime = new EffectiveModelRuntime(
            "test", "gpt-test", ModelProviderProtocols.OpenAIResponses, "test", "test-key",
            subscription ? ModelProviderDefaults.ChatGptBackendEndpoint : ModelProviderDefaults.DefaultOpenAIEndpoint,
            30, null, ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
            AuthMethod: subscription ? ModelProviderAuthMethods.ChatGptOAuth : ModelProviderAuthMethods.ApiKey);
        using var scope = ProviderPipelineOptionsScope.Push(
            new ProviderPipelineOptions(runtime, null, null, false, "standard", false, null));
        var frame = JsonSerializer.Serialize(new
        {
            type = "error", status = 429, error = new { code = "rate_limit_exceeded", message },
            headers = new Dictionary<string, string?> { ["retry-after"] = retryAfter }
        });
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes($"data: {frame}\n\n"));
        using var http = new HttpClient(new SseHandler(stream));
        using var client = new OpenAIResponsesToolSearchChatClient(CreateClient(http), "gpt-test", false);

        var exception = await Assert.ThrowsAsync<ProviderFailureException>(() =>
            client.GetResponseAsync([new ChatMessage(ChatRole.User, "hello")]));

        Assert.Equal(expected, exception.Failure.Kind);
        Assert.Equal(seconds, exception.Failure.ServerRetryAfter?.TotalSeconds);
    }

    private static SdkResponsesToolSearchTransport CreateTransport(HttpClient http) => new(CreateClient(http));

    private static ResponsesClient CreateClient(HttpClient http)
    {
        var sdk = new OpenAIClient(new ApiKeyCredential("test-key"), new OpenAIClientOptions
        {
            Endpoint = new Uri("https://provider.invalid/v1"),
            Transport = new HttpClientPipelineTransport(http)
        });
        return sdk.GetResponsesClient();
    }

    private static CreateResponseOptions Options() => new() { Model = "gpt-test", StreamingEnabled = true };

    private sealed class SseHandler(Stream stream) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var content = new StreamContent(stream);
            content.Headers.ContentType = new MediaTypeHeaderValue("text/event-stream");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = content });
        }
    }
}
