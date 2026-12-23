using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Contributions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class ImageContentSanitizingChatClientTests
{
    public static TheoryData<string> RichResultShapes => new()
    {
        "list",
        "array",
        "deserialized"
    };

    [Fact]
    public async Task GetStreamingResponseAsync_InvalidToolImage_AddsPlaceholderWithoutPromotingImage()
    {
        using var inner = new CapturingChatClient();
        using var client = new ImageContentSanitizingChatClient(inner, textOnlyToolResults: true);

        _ = await CollectStreamingAsync(client.GetStreamingResponseAsync(CreateToolResultMessages(
            new DataContent(new byte[] { 1, 2, 3 }, "image/bmp"))));

        Assert.DoesNotContain(
            inner.LastMessages,
            message => message.Role == ChatRole.User &&
                       message.Contents.OfType<DataContent>().Any());
        var tool = Assert.Single(inner.LastMessages, message => message.Role == ChatRole.Tool);
        var result = Assert.Single(tool.Contents.OfType<FunctionResultContent>());
        var text = Assert.IsType<string>(result.Result);
        Assert.Contains(ModelImageInputPreparer.CouldNotProcessPlaceholder, text, StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(RichResultShapes))]
    public async Task GetStreamingResponseAsync_RichResultShapes_NeverSerializeImageAsText(string shape)
    {
        using var inner = new CapturingChatClient();
        using var client = new ImageContentSanitizingChatClient(inner, textOnlyToolResults: true);
        var contents = new List<AIContent>
        {
            new TextContent("screenshot"),
            new DataContent(CreateBmpBytes(), "image/bmp")
        };
        object result = shape switch
        {
            "list" => contents,
            "array" => contents.ToArray(),
            "deserialized" => JsonSerializer.SerializeToElement(
                contents,
                DotCraft.Sessions.SessionPersistenceJsonOptions.Default),
            _ => throw new ArgumentOutOfRangeException(nameof(shape))
        };

        _ = await CollectStreamingAsync(client.GetStreamingResponseAsync(CreateToolResultMessages(result)));

        Assert.DoesNotContain(
            inner.LastMessages.SelectMany(message => message.Contents).OfType<TextContent>(),
            text => text.Text.Contains("data:image/", StringComparison.OrdinalIgnoreCase));
        var syntheticUser = Assert.Single(
            inner.LastMessages,
            message => message.Role == ChatRole.User && message.Contents.OfType<DataContent>().Any());
        var image = Assert.Single(syntheticUser.Contents.OfType<DataContent>());
        Assert.Equal("image/png", image.MediaType);
        Assert.Equal((1, 1), ImageFixture.PngSize(image.Data.Span));
    }

    [Fact]
    public async Task ToolImagesStayWithTheOriginalCallByDefault()
    {
        var inner = new CapturingChatClient();
        using var client = new BuiltInChatMiddleware.ImageSanitizing().Wrap(
            inner, new ChatPipelineContext());

        _ = await CollectStreamingAsync(client.GetStreamingResponseAsync(CreateToolResultMessages(ScreenshotResult())));

        Assert.Equal(new[] { ChatRole.User, ChatRole.Assistant, ChatRole.Tool }, inner.LastMessages.Select(m => m.Role));
        var result = Assert.IsType<FunctionResultContent>(Assert.Single(inner.LastMessages[^1].Contents));
        Assert.Equal("call-1", result.CallId);
        var contents = Assert.IsAssignableFrom<IEnumerable<AIContent>>(result.Result);
        Assert.Equal("image/png", Assert.Single(contents.OfType<DataContent>()).MediaType);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetStreamingResponseAsync_LaterRequest_StartsWithEarlierRequest(bool textOnlyToolResults)
    {
        using var inner = new CapturingChatClient();
        using var client = new ImageContentSanitizingChatClient(inner, textOnlyToolResults);
        var history = new List<ChatMessage>
        {
            new(ChatRole.User, "inspect"),
            new(ChatRole.Assistant, (IList<AIContent>)
            [
                new FunctionCallContent("call-1", "Screenshot"),
                new FunctionCallContent("call-2", "Screenshot")
            ]),
            new(ChatRole.Tool, (IList<AIContent>)[new FunctionResultContent("call-1", ScreenshotResult())]),
            new(ChatRole.Tool, (IList<AIContent>)[new FunctionResultContent("call-2", ScreenshotResult())])
        };

        _ = await CollectStreamingAsync(client.GetStreamingResponseAsync(history));
        var first = inner.LastMessages.Select(Signature).ToList();
        history.Add(new ChatMessage(ChatRole.Assistant, "two red pixels"));
        history.Add(new ChatMessage(ChatRole.User, "thanks"));
        _ = await CollectStreamingAsync(client.GetStreamingResponseAsync(history));
        var second = inner.LastMessages.Select(Signature).ToList();

        Assert.Equal(first, second.Take(first.Count));
        Assert.Equal(first.Count + 2, second.Count);
        var images = inner.LastMessages.SelectMany(message => message.Contents)
            .SelectMany(content => content is FunctionResultContent { Result: IEnumerable<AIContent> items } ? items : [content])
            .OfType<DataContent>();
        Assert.Equal(2, images.Count());
        if (textOnlyToolResults)
        {
            Assert.Equal(ChatRole.User, inner.LastMessages[4].Role);
            Assert.Equal(2, inner.LastMessages[4].Contents.OfType<DataContent>().Count());
        }
    }

    private static List<AIContent> ScreenshotResult() =>
    [
        new TextContent("screenshot"),
        new DataContent(CreateBmpBytes(), "image/bmp")
    ];

    private static string Signature(ChatMessage message) =>
        $"{message.Role}:" + string.Join("|", message.Contents.Select(content => content switch
        {
            FunctionResultContent result => $"result:{result.CallId}:{ImageContentSanitizingChatClient.DescribeResult(result.Result)}",
            DataContent data => $"data:{data.MediaType}:{Convert.ToBase64String(data.Data.Span)}",
            _ => content.ToString()
        }));

    private static IReadOnlyList<ChatMessage> CreateToolResultMessages(DataContent image) =>
        CreateToolResultMessages((IList<AIContent>)
        [
            new TextContent("Image: text_object0.bmp"),
            image
        ]);

    private static IReadOnlyList<ChatMessage> CreateToolResultMessages(object result) =>
    [
        new ChatMessage(ChatRole.User, "inspect"),
        new ChatMessage(ChatRole.Assistant, (IList<AIContent>)
        [
            new FunctionCallContent(
                "call-1",
                "ReadFile",
                new Dictionary<string, object?> { ["path"] = "text_object0.bmp" })
        ]),
        new ChatMessage(ChatRole.Tool, (IList<AIContent>)
        [
            new FunctionResultContent(
                "call-1",
                result)
        ])
    ];

    private static async Task<List<ChatResponseUpdate>> CollectStreamingAsync(
        IAsyncEnumerable<ChatResponseUpdate> streaming)
    {
        var updates = new List<ChatResponseUpdate>();
        await foreach (var update in streaming)
            updates.Add(update);
        return updates;
    }

    [Fact]
    public async Task GetResponseAsync_AudioToolResult_IsPreservedOnlyWhenEnabled()
    {
        var audioBytes = new byte[] { 1, 2, 3, 4 };
        IList<AIContent> audioResult = [new DataContent(audioBytes, "audio/wav")];

        using var audioInner = new CapturingChatClient();
        using var audioClient = new ImageContentSanitizingChatClient(audioInner, preserveAudioToolResults: true);
        await audioClient.GetResponseAsync(CreateToolResultMessages((object)audioResult));
        var preservedResult = Assert.Single(
            Assert.Single(audioInner.LastMessages, m => m.Role == ChatRole.Tool).Contents.OfType<FunctionResultContent>());
        var preservedItems = Assert.IsAssignableFrom<IReadOnlyList<AIContent>>(preservedResult.Result);
        var preservedAudio = Assert.IsType<DataContent>(Assert.Single(preservedItems));
        Assert.Equal("audio/wav", preservedAudio.MediaType);
        Assert.Equal(audioBytes, preservedAudio.Data.ToArray());

        using var defaultInner = new CapturingChatClient();
        using var defaultClient = new ImageContentSanitizingChatClient(defaultInner);
        await defaultClient.GetResponseAsync(CreateToolResultMessages((object)audioResult));
        var fallbackResult = Assert.Single(
            Assert.Single(defaultInner.LastMessages, m => m.Role == ChatRole.Tool).Contents.OfType<FunctionResultContent>());
        var fallbackItems = Assert.IsAssignableFrom<IReadOnlyList<AIContent>>(fallbackResult.Result);
        var placeholder = Assert.IsType<TextContent>(Assert.Single(fallbackItems));
        Assert.Contains("audio/wav", placeholder.Text, StringComparison.Ordinal);
    }

    private static byte[] CreateBmpBytes() => ImageFixture.Red("image/bmp");

    private sealed class CapturingChatClient : IChatClient
    {
        public IReadOnlyList<ChatMessage> LastMessages { get; private set; } = [];

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            LastMessages = chatMessages.ToList();
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            LastMessages = chatMessages.ToList();
            yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) =>
            serviceType.IsInstanceOfType(this) ? this : null;

        public void Dispose()
        {
        }
    }
}
