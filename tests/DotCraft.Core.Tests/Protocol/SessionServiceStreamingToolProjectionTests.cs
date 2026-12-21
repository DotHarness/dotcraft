using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceStreamingToolProjectionTests : SessionServiceRuntimeSignalTestBase
{
    [Fact]
    public async Task ReusedArgumentIndexProjectsDistinctToolItemsWithinTheSameTurn()
    {
        const string toolName = "ExampleTool";
        (string CallId, string Path)[] calls = [("call-first", "first.txt"), ("call-second", "second.txt")];
        var updates = new List<ChatResponseUpdate>();
        foreach (var (callId, path) in calls)
        {
            updates.Add(new(ChatRole.Assistant, [new ToolCallArgumentsDeltaContent
            {
                ToolCallIndex = 0,
                ToolName = toolName,
                CallId = callId,
                ArgumentsDelta = "{\"path\":\"" + path + "\"}"
            }]));
            updates.Add(new(ChatRole.Assistant, [new FunctionCallContent(
                callId, toolName, new Dictionary<string, object?> { ["path"] = path })]));
            updates.Add(new(ChatRole.Assistant, [new FunctionResultContent(callId, "Read complete.")]));
        }

        updates.Add(new(ChatRole.Assistant, [new TextContent("Done.")]));

        using var client = new FakeChatClient(updates.ToArray());
        await using var factory = CreateAgentFactory(client);
        var service = CreateService(factory, client);
        var thread = await service.CreateThreadAsync(MakeIdentity());

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("Read both files.")]));

        var previews = events.Where(evt => evt.ToolCallArgumentsDeltaPayload is not null).ToArray();
        Assert.Equal(2, previews.Length);
        Assert.NotEqual(previews[0].ItemId, previews[1].ItemId);
        foreach (var (callId, path) in calls)
        {
            var preview = Assert.Single(previews, evt => evt.ToolCallArgumentsDeltaPayload!.CallId == callId);
            var started = Assert.Single(events, evt => evt.EventType == SessionEventType.ItemStarted
                && evt.ItemPayload?.Payload is ToolCallPayload payload && payload.CallId == callId);
            var completed = Assert.Single(events, evt => evt.EventType == SessionEventType.ItemCompleted
                && evt.ItemPayload?.Payload is ToolCallPayload payload && payload.CallId == callId);

            Assert.Equal(started.ItemId, preview.ItemId);
            Assert.Equal(preview.ItemId, completed.ItemId);
            Assert.Equal(path, Assert.IsType<ToolCallPayload>(completed.ItemPayload!.Payload).Arguments?["path"]?.ToString());
        }
    }

    [Fact]
    public async Task HandoverClosesOutstandingPreviewsBeforeArgumentIndicesAreReused()
    {
        using var client = new FakeChatClient([
            Preview(0, "declined", "ExampleTool"),
            Preview(1, "declined-mcp", "mcp__code_host_apps__get_me"),
            new(ChatRole.Assistant, [new ModelFallbackContent("first", "second", JsonElement.Parse("""{"type":"refusal"}"""))]),
            Preview(0, "serving", "ExampleTool"),
            new(ChatRole.Assistant, [new FunctionCallContent("serving", "ExampleTool")]),
            new(ChatRole.Assistant, [new FunctionResultContent("serving", "Done.")])
        ]);
        await using var factory = CreateAgentFactory(client, [new NamespacedMcpToolSource()]);
        var service = CreateService(factory, client);
        var thread = await service.CreateThreadAsync(MakeIdentity());

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("Run the tool.")]));

        var previews = events.Where(evt => evt.ToolCallArgumentsDeltaPayload is not null).ToArray();
        Assert.Equal(3, previews.Length);
        Assert.NotEqual(previews[0].ItemId, previews[2].ItemId);
        await using var store = new ThreadStore(_tempDir);
        var saved = await store.LoadThreadAsync(thread.Id);
        var turn = Assert.Single(saved!.Turns);
        foreach (var preview in previews.Take(2))
        {
            var closed = Assert.Single(events, evt => evt.EventType == SessionEventType.ItemCompleted && evt.ItemId == preview.ItemId);
            Assert.True(events.IndexOf(closed) < events.IndexOf(previews[2]));
            Assert.DoesNotContain(turn.Items, item => item.Id == preview.ItemId);
        }

        Assert.Contains(events, evt => evt.ItemPayload?.Payload is McpToolCallPayload
            { CallId: "declined-mcp", Status: "failed", ErrorCode: "model_fallback" });
        Assert.Contains(turn.Items, item => item.Id == previews[2].ItemId && item.Status == ItemStatus.Completed);

        static ChatResponseUpdate Preview(int index, string id, string name) =>
            new(ChatRole.Assistant, [new ToolCallArgumentsDeltaContent
            {
                ToolCallIndex = index,
                CallId = id,
                ToolName = name,
                ArgumentsDelta = """{"key":"value"}"""
            }]);
    }
}
