using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Sessions;
using Xunit;
using MethodNames = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerThreadLifecycleTests
{
    [Fact]
    public async Task ThreadTurnsList_Summary_KeepsWhatAFoldedTurnShows()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "summarize the release");
        var turn = Assert.Single(thread.Turns);
        AddItem(turn, "reasoning", ItemType.ReasoningContent, new ReasoningContentPayload { Text = "thinking" });
        AddToolPair(turn, "read", "ReadFile", null, structuredContent: null);
        AddItem(turn, "execution", ItemType.ToolExecution, new ToolExecutionPayload { CallId = "read", ToolName = "ReadFile" });
        AddToolPair(turn, "write", "WriteFile", null, new JsonObject { ["kind"] = "fileChange", ["changes"] = new JsonArray() });
        AddToolPair(turn, "plan", "CreatePlan", null, structuredContent: null);
        AddItem(turn, "command", ItemType.CommandExecution, new CommandExecutionPayload { Command = "dotnet test", CallId = "read" });
        AddItem(turn, "image", ItemType.ImageGeneration, new ImageGenerationPayload { CallId = "image", Status = "completed" });
        AddItem(turn, "task", ItemType.DynamicToolCall, new DynamicToolCallPayload
        {
            Namespace = "desktop", ToolName = "CreateThread", ProviderFlatName = "desktop__CreateThread", CallId = "task"
        });
        AddItem(turn, "final", ItemType.AgentMessage, new AgentMessagePayload { Text = "Done." });
        await _h.Service.SeedThreadAsync(thread);

        var none = await ListTurnsAsync(new { threadId = thread.Id });
        Assert.False(none.GetProperty("data")[0].TryGetProperty("items", out _));

        var summary = (await ListTurnsAsync(new
        {
            threadId = thread.Id,
            itemsView = "summary",
            summaryTools = new object[] { new { name = "CreatePlan" }, new { name = "CreateThread", @namespace = "desktop" } }
        })).GetProperty("data")[0];

        Assert.Equal("summary", summary.GetProperty("itemsView").GetString());
        Assert.Equal(
            ["turn_001_user", "write_call", "write_result", "plan_call", "plan_result", "image", "task", "final"],
            summary.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetString()!));
        Assert.Equal(await CountTurnItemsAsync(thread.Id, turn.Id), summary.GetProperty("itemCount").GetInt32());
    }

    [Fact]
    public async Task FileChanges_AreDeferredOnlyInSummariesAndReadableByCallId()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "edit this file");
        var turn = Assert.Single(thread.Turns);
        AddItem(turn, "edit", ItemType.ToolCall, new ToolCallPayload
        {
            CallId = "write", ToolName = "WriteFile", ProviderFlatName = "WriteFile",
            Arguments = new JsonObject { ["path"] = "sample.txt", ["content"] = "entire file" }
        });
        AddItem(turn, "result", ItemType.ToolResult, new ToolResultPayload
        {
            CallId = "write", ToolName = "WriteFile", ProviderFlatName = "WriteFile",
            StructuredContent = JsonNode.Parse("""
                {"kind":"fileChange","writeState":"applied","changes":[
                  {"path":"sample.txt","kind":"add","diff":"large diff","additions":4,"deletions":0}
                ]}
                """)
        });
        await _h.Service.SeedThreadAsync(thread);

        var page = await ListTurnsAsync(new { threadId = thread.Id, itemsView = "summary" });
        var restored = await ResumePageAsync(thread.Id, new { limit = 1, itemsView = "summary" });
        foreach (var summary in new[] { page, restored.GetProperty("initialTurnsPage") })
        {
            var items = summary.GetProperty("data")[0].GetProperty("items");
            Assert.Empty(items[1].GetProperty("payload").GetProperty("arguments").EnumerateObject());
            var change = items[2].GetProperty("payload").GetProperty("structuredContent");
            Assert.True(change.GetProperty("diffDeferred").GetBoolean());
            Assert.Equal("applied", change.GetProperty("writeState").GetString());
            var file = Assert.Single(change.GetProperty("changes").EnumerateArray());
            Assert.Equal("sample.txt", file.GetProperty("path").GetString());
            Assert.Equal(4, file.GetProperty("additions").GetInt32());
            Assert.False(file.TryGetProperty("diff", out _));
        }

        var detail = await ReadRetrievalAsync(MethodNames.ThreadItemsRead,
            new { threadId = thread.Id, turnId = turn.Id, callIds = new[] { "write" } });
        var pair = detail.GetProperty("data");
        var arguments = pair[0].GetProperty("item").GetProperty("payload").GetProperty("arguments");
        Assert.Equal("entire file", arguments.GetProperty("content").GetString());
        var content = pair[1].GetProperty("item").GetProperty("payload").GetProperty("structuredContent");
        Assert.False(content.TryGetProperty("diffDeferred", out _));
        Assert.Equal("large diff", content.GetProperty("changes")[0].GetProperty("diff").GetString());
    }

    [Fact]
    public async Task Summary_PreservesFailedTargetAndRepeatedLineIdentityWithoutTransferringText()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "edit");
        var turn = Assert.Single(thread.Turns);
        void Edit(string id, string? diff)
        {
            AddItem(turn, "edit_" + id, ItemType.ToolCall, new ToolCallPayload
            {
                CallId = id, ToolName = "EditFile", ProviderFlatName = "EditFile",
                Arguments = new JsonObject { ["path"] = "sample.txt", ["newText"] = "replacement" }
            });
            var changes = new JsonArray();
            if (diff != null)
                changes.Add(new JsonObject { ["path"] = "sample.txt", ["diff"] = diff, ["kind"] = "update" });
            AddItem(turn, "result_" + id, ItemType.ToolResult, new ToolResultPayload
            {
                CallId = id, ToolName = "EditFile", ProviderFlatName = "EditFile",
                StructuredContent = new JsonObject { ["kind"] = "fileChange", ["changes"] = changes }
            });
        }
        Edit("failed", null);
        Edit("first", "@@ -1 +1 @@\n-original\n+intermediate\n");
        Edit("second", "@@ -1 +1 @@\n-intermediate\n+original\n");
        await _h.Service.SeedThreadAsync(thread);

        var page = await ListTurnsAsync(new { threadId = thread.Id, itemsView = "summary" });
        var items = page.GetProperty("data")[0].GetProperty("items");
        var arguments = items[1].GetProperty("payload").GetProperty("arguments");
        Assert.Equal("sample.txt", arguments.GetProperty("path").GetString());
        Assert.False(arguments.TryGetProperty("newText", out _));
        string? Map(int index) => items[index].GetProperty("payload").GetProperty("structuredContent")
            .GetProperty("changes")[0].GetProperty("lineMap").GetString();
        Assert.Equal("@@ -1 +1 @@\n-0\n+1\n", Map(4));
        Assert.Equal("@@ -1 +1 @@\n-1\n+0\n", Map(6));
    }

    [Fact]
    public async Task ThreadTurnsList_Summary_SelectsCandidatesWhenWorkFollowsTheLastMessage()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "keep going");
        var turn = Assert.Single(thread.Turns);
        AddItem(turn, "progress", ItemType.AgentMessage, new AgentMessagePayload { Text = "Continuing with the tests." });
        AddToolPair(turn, "read", "ReadFile", null, structuredContent: null);
        AddItem(turn, "reasoning", ItemType.ReasoningContent, new ReasoningContentPayload { Text = "waiting" });
        AddItem(turn, "notice", ItemType.UserMessage, new UserMessagePayload { Text = "Background command finished" });
        await _h.Service.SeedThreadAsync(thread);

        var summary = (await ListTurnsAsync(new { threadId = thread.Id, itemsView = "summary" })).GetProperty("data")[0];

        Assert.Equal("summary", summary.GetProperty("itemsView").GetString());
        Assert.Equal(
            ["turn_001_user", "progress", "notice"],
            summary.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetString()!));
        Assert.Equal(6, summary.GetProperty("itemCount").GetInt32());
    }

    [Fact]
    public async Task ThreadTurnsList_Summary_RejectsInvalidViews()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "first");
        await _h.Service.SeedThreadAsync(thread);

        await AssertInvalidParamsAsync(MethodNames.ThreadTurnsList, new { threadId = thread.Id, itemsView = "full" });
        await AssertInvalidParamsAsync(MethodNames.ThreadTurnsList, new
        {
            threadId = thread.Id,
            summaryTools = new object[] { new { name = "CreatePlan" } }
        });
        await AssertInvalidParamsAsync(MethodNames.ThreadTurnsList, new
        {
            threadId = thread.Id,
            itemsView = "summary",
            summaryTools = Enumerable.Range(0, 33).Select(index => new { name = $"Tool{index}" }).ToArray()
        });
    }

    private async Task<int> CountTurnItemsAsync(string threadId, string turnId)
    {
        await _h.ExecuteRequestAsync(_h.BuildRequest(MethodNames.ThreadItemsList, new { threadId, turnId }));
        var doc = await _h.Transport.ReadNextSentAsync();
        CoreAppServerTestHarness.AssertIsSuccessResponse(doc);
        return doc.RootElement.GetProperty("result").GetProperty("data").GetArrayLength();
    }

    private static void AddToolPair(SessionTurn turn, string callId, string toolName, string? ns, JsonNode? structuredContent)
    {
        AddItem(turn, $"{callId}_call", ItemType.ToolCall, new ToolCallPayload
        {
            Namespace = ns, ToolName = toolName, ProviderFlatName = toolName, CallId = callId
        });
        AddItem(turn, $"{callId}_result", ItemType.ToolResult, new ToolResultPayload
        {
            Namespace = ns, ToolName = toolName, ProviderFlatName = toolName, CallId = callId, Result = "ok",
            StructuredContent = structuredContent
        });
    }

    private static void AddItem(SessionTurn turn, string id, ItemType type, object payload)
    {
        var at = turn.StartedAt.AddMilliseconds(turn.Items.Count);
        turn.Items.Add(new SessionItem
        {
            Id = id,
            TurnId = turn.Id,
            Type = type,
            Status = ItemStatus.Completed,
            CreatedAt = at,
            CompletedAt = at,
            Payload = payload
        });
    }
}
