using System.Text.Json;
using DotCraft.Context.Compaction;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using OpenAI.Responses;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Agents;

public sealed partial class OpenAIResponsesToolSearchChatClientTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FallbackSummary_LeavesNativeSearchPairWithoutLoadedTools(bool restoreHistory)
    {
        var output = new NativeToolSearchOutput([NativeToolSearchTool.ToOutputTool(
            AIFunctionFactory.Create(() => "ok", name: "Inspect"))]);
        ChatMessage[] history =
        [
            new(ChatRole.User, "Find an inspection tool"),
            new(ChatRole.Assistant, [new FunctionCallContent("s1", NativeToolSearchTool.ToolName,
                new Dictionary<string, object?> { ["query"] = "inspection" })]),
            new(ChatRole.Tool, [new FunctionResultContent("s1", output)])
        ];
        if (restoreHistory)
        {
            var codec = new ModelHistoryCodec();
            history = history.Select(message => codec.Decode(codec.Encode(message, "turn_001"))).ToArray();
        }

        var transport = new FakeToolSearchTransport(new StreamingResponseOutputTextDeltaUpdate
        {
            ItemId = "msg-1", OutputIndex = 0, ContentIndex = 0, SequenceNumber = 1, Delta = "Summary"
        });
        using var client = CreateClient(new FakeChatClient(new ChatResponse()), transport);
        var attempt = await new FullCompactor(client).CompactAsync(history, snapshot: null);

        Assert.NotNull(attempt.Result);
        using var summary = JsonDocument.Parse(SerializeOptions(Assert.Single(transport.Requests)));
        var request = summary.RootElement;
        Assert.False(request.TryGetProperty("tools", out var tools) && tools.GetArrayLength() > 0);
        var items = request.GetProperty("input").EnumerateArray();
        var call = Assert.Single(items, item => item.GetProperty("type").GetString() == "tool_search_call");
        var result = Assert.Single(items, item => item.GetProperty("type").GetString() == "tool_search_output");
        Assert.Equal("s1", call.GetProperty("call_id").GetString());
        Assert.Equal("s1", result.GetProperty("call_id").GetString());
        Assert.Empty(result.GetProperty("tools").EnumerateArray());

        using var replay = JsonDocument.Parse(CreateRequestJson("gpt-test", history, new ChatOptions()));
        var original = Assert.Single(replay.RootElement.GetProperty("input").EnumerateArray(),
            item => item.GetProperty("type").GetString() == "tool_search_output");
        Assert.Equal("Inspect", Assert.Single(original.GetProperty("tools").EnumerateArray()).GetProperty("name").GetString());
    }
}
