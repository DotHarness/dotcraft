using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Plugins;
using DotCraft.Sessions;
using Xunit;
using MethodNames = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerThreadLifecycleTests
{
    [Fact]
    public async Task ThreadResume_ExcludeTurns_And_ItemsRevision_MatchCommittedHistoryAndInvalidateOnChanges()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "hello");
        await _h.Service.SeedThreadAsync(thread);

        await AssertInvalidParamsAsync(MethodNames.ThreadResume, new
        {
            threadId = thread.Id,
            excludeTurns = true,
            initialTurnsPage = new { limit = 5, itemsView = "summary" }
        });

        var listResult = await ListTurnsAsync(new
        {
            threadId = thread.Id,
            limit = 5,
            sortDirection = "descending",
            itemsView = "summary"
        });
        var listRevision = listResult.GetProperty("itemsRevision").GetString();
        Assert.False(string.IsNullOrWhiteSpace(listRevision));

        var resumeResult = await ReadRetrievalAsync(MethodNames.ThreadResume, new
        {
            threadId = thread.Id,
            excludeTurns = true
        });
        Assert.False(resumeResult.TryGetProperty("initialTurnsPage", out _));
        Assert.Equal(listRevision, resumeResult.GetProperty("itemsRevision").GetString());

        AddCompletedTurn(thread, "turn_002", "second");
        await _h.Service.SeedThreadAsync(thread);
        var divergedResume = await ReadRetrievalAsync(MethodNames.ThreadResume, new
        {
            threadId = thread.Id,
            excludeTurns = true
        });
        Assert.False(divergedResume.TryGetProperty("itemsRevision", out _));

        var secondTurn = thread.Turns[^1];
        _h.Service.PublishThreadEvent(new SessionEvent
        {
            ThreadId = thread.Id,
            TurnId = secondTurn.Id,
            EventType = SessionEventType.TurnStarted,
            Payload = secondTurn
        });
        _h.Service.PublishThreadEvent(new SessionEvent
        {
            ThreadId = thread.Id,
            TurnId = secondTurn.Id,
            EventType = SessionEventType.TurnCompleted,
            Payload = secondTurn
        });
        var updatedList = await ReadResponseForRequestAsync(MethodNames.ThreadTurnsList, new
        {
            threadId = thread.Id,
            limit = 5,
            sortDirection = "descending",
            itemsView = "summary"
        });
        var updatedResume = await ReadResponseForRequestAsync(MethodNames.ThreadResume, new
        {
            threadId = thread.Id,
            excludeTurns = true
        });
        var updatedRevision = updatedResume.GetProperty("itemsRevision").GetString();
        Assert.False(string.IsNullOrWhiteSpace(updatedRevision));
        Assert.NotEqual(listRevision, updatedRevision);
        Assert.Equal(updatedList.GetProperty("itemsRevision").GetString(), updatedRevision);
    }

    [Fact]
    public async Task HistoryProjection_OmitsMaterializedInputParts_AndDefersInlineUserImages()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        var imageBytes = Convert.ToBase64String("fake-png-bytes"u8.ToArray());
        var turn = new SessionTurn
        {
            Id = "turn_001",
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow
        };
        turn.Items.Add(new SessionItem
        {
            Id = "user_001",
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new UserMessagePayload
            {
                Text = "Inspect this screenshot",
                NativeInputParts =
                [
                    new SessionInputPart { Type = "text", Text = "Inspect this screenshot" },
                    new SessionInputPart { Type = "image", Url = $"data:image/webp;base64,{imageBytes}" }
                ],
                MaterializedInputParts =
                [
                    new SessionInputPart { Type = "text", Text = new string('x', 80_000) }
                ]
            }
        });
        thread.Turns.Add(turn);
        await _h.Service.SeedThreadAsync(thread);

        var turnsResult = await ListTurnsAsync(new
        {
            threadId = thread.Id,
            limit = 5,
            itemsView = "summary"
        });
        var summaryUser = Assert.Single(turnsResult.GetProperty("data").EnumerateArray())
            .GetProperty("items").EnumerateArray().Single();
        var summaryPayload = summaryUser.GetProperty("payload");
        Assert.False(summaryPayload.TryGetProperty("materializedInputParts", out _));
        var nativeImage = summaryPayload.GetProperty("nativeInputParts")[1];
        Assert.False(nativeImage.TryGetProperty("url", out _));
        var imageRef = nativeImage.GetProperty("imageRef");
        Assert.Equal("turn_001", imageRef.GetProperty("turnId").GetString());
        Assert.Equal("user_001", imageRef.GetProperty("itemId").GetString());
        Assert.Equal(1, imageRef.GetProperty("index").GetInt32());
        Assert.Equal("image/webp", imageRef.GetProperty("mediaType").GetString());

        var readItemsResult = await ReadRetrievalAsync(MethodNames.ThreadItemsRead, new
        {
            threadId = thread.Id,
            turnId = "turn_001",
            itemIds = new[] { "user_001" }
        });
        var readPayload = Assert.Single(readItemsResult.GetProperty("data").EnumerateArray())
            .GetProperty("item").GetProperty("payload");
        Assert.False(readPayload.TryGetProperty("materializedInputParts", out _));
        Assert.False(readPayload.GetProperty("nativeInputParts")[1].TryGetProperty("url", out _));

        var imageResult = await ReadRetrievalAsync(MethodNames.ThreadImageRead, new
        {
            threadId = thread.Id,
            turnId = "turn_001",
            itemId = "user_001",
            index = 1
        });
        Assert.Equal(imageBytes, imageResult.GetProperty("dataBase64").GetString());
        Assert.Equal("image/webp", imageResult.GetProperty("mediaType").GetString());
    }

    [Fact]
    public async Task ThreadItemsList_DeferOutput_DefersOnlyEligibleSingleTurnEntriesOnEnvelope_AndHydratesViaItemsRead()
    {
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", "run commands and mcp tools");
        var turn = Assert.Single(thread.Turns);

        AddItem(turn, "cmd_ok", ItemType.CommandExecution, new CommandExecutionPayload
        {
            Command = "dotnet test",
            CallId = "call_cmd_ok",
            Status = "completed",
            ExitCode = 0,
            AggregatedOutput = "passed output"
        });
        AddItem(turn, "cmd_ok_result", ItemType.ToolResult, new ToolResultPayload
        {
            CallId = "call_cmd_ok",
            ToolName = "Exec",
            ProviderFlatName = "Exec",
            Result = "passed output",
            Success = true
        });
        AddItem(turn, "cmd_failed", ItemType.CommandExecution, new CommandExecutionPayload
        {
            Command = "dotnet test",
            CallId = "call_cmd_failed",
            Status = "completed",
            ExitCode = 1,
            AggregatedOutput = "failure detail"
        });
        AddItem(turn, "cmd_live", ItemType.CommandExecution, new CommandExecutionPayload
        {
            Command = "tail -f log",
            CallId = "call_cmd_live",
            Status = "inProgress",
            AggregatedOutput = "streaming line"
        });
        AddItem(turn, "mcp_text", ItemType.McpToolCall, new McpToolCallPayload
        {
            ToolName = "QueryDocs",
            ProviderFlatName = "mcp__docs__QueryDocs",
            CallId = "call_mcp_text",
            Status = "completed",
            Success = true,
            Content = new JsonArray { new JsonObject { ["type"] = "text", ["text"] = "plain mcp output" } },
            ModelContentItems = [new PluginFunctionContentItem { Type = "text", Text = "plain mcp output" }]
        });
        AddItem(turn, "mcp_structured", ItemType.McpToolCall, new McpToolCallPayload
        {
            ToolName = "RenderBoard",
            ProviderFlatName = "mcp__board__RenderBoard",
            CallId = "call_mcp_structured",
            Status = "completed",
            Success = true,
            Content = new JsonArray { new JsonObject { ["type"] = "text", ["text"] = "board summary" } },
            StructuredContent = new JsonObject { ["rows"] = 3 }
        });
        AddItem(turn, "mcp_app", ItemType.McpToolCall, new McpToolCallPayload
        {
            ToolName = "OpenApp",
            ProviderFlatName = "mcp__ui__OpenApp",
            CallId = "call_mcp_app",
            Status = "completed",
            Success = true,
            McpAppResourceUri = "ui://board/view",
            Content = new JsonArray { new JsonObject { ["type"] = "text", ["text"] = "ui fallback" } }
        });
        AddItem(turn, "read_result", ItemType.ToolResult, new ToolResultPayload
        {
            CallId = "call_read",
            ToolName = "ReadFile",
            ProviderFlatName = "ReadFile",
            Result = "file contents",
            Success = true
        });
        await _h.Service.SeedThreadAsync(thread);

        var deferredResult = await ReadRetrievalAsync(MethodNames.ThreadItemsList, new
        {
            threadId = thread.Id,
            turnId = "turn_001",
            sortDirection = "ascending",
            deferOutput = new { commandExecution = true, mcpToolCall = true }
        });
        var deferredById = deferredResult.GetProperty("data").EnumerateArray()
            .ToDictionary(entry => entry.GetProperty("item").GetProperty("id").GetString()!);

        Assert.True(deferredById["cmd_ok"].GetProperty("outputDeferred").GetBoolean());
        Assert.Equal(string.Empty, deferredById["cmd_ok"].GetProperty("item").GetProperty("payload").GetProperty("aggregatedOutput").GetString());
        Assert.False(deferredById["cmd_ok"].GetProperty("item").GetProperty("payload").TryGetProperty("outputDeferred", out _));

        Assert.True(deferredById["cmd_ok_result"].GetProperty("outputDeferred").GetBoolean());
        Assert.Equal(string.Empty, deferredById["cmd_ok_result"].GetProperty("item").GetProperty("payload").GetProperty("result").GetString());

        Assert.False(deferredById["cmd_failed"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("failure detail", deferredById["cmd_failed"].GetProperty("item").GetProperty("payload").GetProperty("aggregatedOutput").GetString());

        Assert.False(deferredById["cmd_live"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("streaming line", deferredById["cmd_live"].GetProperty("item").GetProperty("payload").GetProperty("aggregatedOutput").GetString());

        Assert.True(deferredById["mcp_text"].GetProperty("outputDeferred").GetBoolean());
        Assert.Empty(deferredById["mcp_text"].GetProperty("item").GetProperty("payload").GetProperty("content").EnumerateArray());
        Assert.False(deferredById["mcp_text"].GetProperty("item").GetProperty("payload").TryGetProperty("modelContentItems", out _));

        Assert.False(deferredById["mcp_structured"].TryGetProperty("outputDeferred", out _));
        Assert.False(deferredById["mcp_app"].TryGetProperty("outputDeferred", out _));
        Assert.False(deferredById["read_result"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("file contents", deferredById["read_result"].GetProperty("item").GetProperty("payload").GetProperty("result").GetString());

        var threadWideResult = await ReadRetrievalAsync(MethodNames.ThreadItemsList, new
        {
            threadId = thread.Id,
            sortDirection = "ascending",
            deferOutput = new { commandExecution = true, mcpToolCall = true }
        });
        var threadWideById = threadWideResult.GetProperty("data").EnumerateArray()
            .ToDictionary(entry => entry.GetProperty("item").GetProperty("id").GetString()!);
        Assert.False(threadWideById["cmd_ok"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("passed output", threadWideById["cmd_ok"].GetProperty("item").GetProperty("payload").GetProperty("aggregatedOutput").GetString());

        var readResult = await ReadRetrievalAsync(MethodNames.ThreadItemsRead, new
        {
            threadId = thread.Id,
            turnId = "turn_001",
            callIds = new[] { "call_cmd_ok", "call_mcp_text" }
        });
        var readById = readResult.GetProperty("data").EnumerateArray()
            .ToDictionary(entry => entry.GetProperty("item").GetProperty("id").GetString()!);
        Assert.False(readById["cmd_ok"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("passed output", readById["cmd_ok"].GetProperty("item").GetProperty("payload").GetProperty("aggregatedOutput").GetString());
        Assert.Equal("passed output", readById["cmd_ok_result"].GetProperty("item").GetProperty("payload").GetProperty("result").GetString());
        Assert.False(readById["mcp_text"].TryGetProperty("outputDeferred", out _));
        Assert.Equal("plain mcp output", readById["mcp_text"].GetProperty("item").GetProperty("payload").GetProperty("content")[0].GetProperty("text").GetString());
    }

    private async Task<JsonElement> ReadResponseForRequestAsync(string method, object parameters)
    {
        var request = _h.BuildRequest(method, parameters);
        var expectedId = request.Id!.ToString();
        await _h.ExecuteRequestAsync(request);
        while (true)
        {
            var message = await _h.Transport.ReadNextSentAsync();
            if (!message.RootElement.TryGetProperty("id", out var id) || id.ToString() != expectedId)
                continue;
            CoreAppServerTestHarness.AssertIsSuccessResponse(message);
            return message.RootElement.GetProperty("result").Clone();
        }
    }
}
