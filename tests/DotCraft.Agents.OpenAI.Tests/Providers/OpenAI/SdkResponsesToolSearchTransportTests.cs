using System.ClientModel;
using System.ClientModel.Primitives;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using DotCraft.Agents;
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

    private static SdkResponsesToolSearchTransport CreateTransport(HttpClient http)
    {
        var sdk = new OpenAIClient(new ApiKeyCredential("test-key"), new OpenAIClientOptions
        {
            Endpoint = new Uri("https://provider.invalid/v1"),
            Transport = new HttpClientPipelineTransport(http)
        });
        return new SdkResponsesToolSearchTransport(sdk.GetResponsesClient());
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
