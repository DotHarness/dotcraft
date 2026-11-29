using System.Text.Json;
using Microsoft.Extensions.AI;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using DotCraft.Configuration;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using ImageGenerationPayload = DotCraft.Sessions.ImageGenerationPayload;
using WebSearchPayload = DotCraft.Sessions.WebSearchPayload;
using ToolExecutionPayload = DotCraft.Sessions.ToolExecutionPayload;
using UserInputRequestPayload = DotCraft.Sessions.UserInputRequestPayload;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionWireModelsTests
{
    [Fact]
    public void ToWire_WithResolvedDataPath_UsesConfiguredRolloutRoot()
    {
        var thread = BuildThread(TurnStatus.Completed);
        var dataPath = Path.Combine(thread.WorkspacePath, ".agents");

        var wire = thread.ToWire(dataPath);

        Assert.Equal(
            Path.Combine(dataPath, "threads", "active", $"{thread.Id}.jsonl"),
            wire.Path);
    }

    [Theory]
    [InlineData(TurnStatus.Completed, false, false, false)]
    [InlineData(TurnStatus.Running, true, false, false)]
    [InlineData(TurnStatus.WaitingApproval, true, true, false)]
    [InlineData(TurnStatus.WaitingInput, true, false, true)]
    public void ToWire_ProjectsLatestTurnStatusIntoRuntime(
        TurnStatus status,
        bool running,
        bool waitingOnApproval,
        bool waitingOnInput)
    {
        var wire = BuildThread(status).ToWire();

        Assert.Equal(running, wire.Runtime.Running);
        Assert.Equal(waitingOnApproval, wire.Runtime.WaitingOnApproval);
        Assert.Equal(waitingOnInput, wire.Runtime.WaitingOnInput);
        Assert.False(wire.Runtime.WaitingOnPlanConfirmation);
    }

    [Fact]
    public void ToWireMethodName_UserInputRequested_ReturnsExpectedMethod()
    {
        var evt = new SessionEvent
        {
            EventId = "e1",
            EventType = SessionEventType.UserInputRequested,
            ThreadId = "thread_1",
            TurnId = "turn_1",
            ItemId = "item_1",
            Timestamp = DateTimeOffset.UtcNow,
            Payload = new SessionItem
            {
                Id = "item_1",
                TurnId = "turn_1",
                Type = ItemType.UserInputRequest,
                Status = ItemStatus.Completed,
                Payload = new UserInputRequestPayload { RequestId = "req_1", IsBlocking = true }
            }
        };

        Assert.Equal("item/tool/requestUserInput", evt.ToWireMethodName());
    }

    [Fact]
    public void ToWireMethodName_ToolCallArgumentsDelta_ReturnsExpectedMethod()
    {
        var evt = new SessionEvent
        {
            EventId = "e1",
            EventType = SessionEventType.ItemDelta,
            ThreadId = "thread_1",
            TurnId = "turn_1",
            ItemId = "item_1",
            Timestamp = DateTimeOffset.UtcNow,
            Payload = new ToolCallArgumentsDelta
            {
                ToolName = "WriteFile",
                CallId = "call_1",
                Delta = "{\"content\":\"hello\""
            }
        };

        Assert.Equal("item/toolCall/argumentsDelta", evt.ToWireMethodName());
    }

    [Fact]
    public void ToWire_ToolCallArgumentsDelta_SerializesPayloadShape()
    {
        var evt = new SessionEvent
        {
            EventId = "e1",
            EventType = SessionEventType.ItemDelta,
            ThreadId = "thread_1",
            TurnId = "turn_1",
            ItemId = "item_1",
            Timestamp = DateTimeOffset.UtcNow,
            Payload = new ToolCallArgumentsDelta
            {
                ToolName = "WriteFile",
                CallId = "call_1",
                Delta = "{\"content\":\"hello\""
            }
        };

        var wire = evt.ToWire();
        Assert.Equal("toolCallArgumentsDelta", wire.PayloadKind);

        var payloadJson = System.Text.Json.JsonSerializer.Serialize(
            wire.Payload, SessionWireJsonOptions.Default);
        using var doc = System.Text.Json.JsonDocument.Parse(payloadJson);
        var root = doc.RootElement;
        Assert.Equal("toolCallArguments", root.GetProperty("deltaKind").GetString());
        Assert.Equal("WriteFile", root.GetProperty("toolName").GetString());
        Assert.Equal("call_1", root.GetProperty("callId").GetString());
        Assert.Equal("{\"content\":\"hello\"", root.GetProperty("delta").GetString());
    }

    [Fact]
    public void ToWire_TurnDiffUpdated_MapsMethodAndRoundTripsPayload()
    {
        var payload = new TurnDiffUpdatedPayload { Diff = "diff --git a/a.txt b/a.txt\n" };
        var evt = new SessionEvent
        {
            EventId = "e1",
            EventType = SessionEventType.TurnDiffUpdated,
            ThreadId = "thread_1",
            TurnId = "turn_1",
            Timestamp = DateTimeOffset.UtcNow,
            Payload = payload
        };

        Assert.Equal("turn/diff/updated", evt.ToWireMethodName());
        var wire = evt.ToWire();
        Assert.Equal("turnDiffUpdated", wire.PayloadKind);

        var payloadJson = JsonSerializer.Serialize(wire.Payload, SessionWireJsonOptions.Default);
        using var doc = JsonDocument.Parse(payloadJson);
        var property = Assert.Single(doc.RootElement.EnumerateObject());
        Assert.Equal("diff", property.Name);
        Assert.Equal(payload.Diff, property.Value.GetString());
        Assert.Equal(payload, JsonSerializer.Deserialize<TurnDiffUpdatedPayload>(payloadJson, SessionWireJsonOptions.Default));
    }

    [Fact]
    public void SessionWireJsonOptions_ReadsReasoningConfigurationStrings()
    {
        const string json = """
            {
              "id": "thread_1",
              "configuration": {
                "reasoning": {
                  "enabled": true,
                  "effort": "medium",
                  "output": "full"
                }
              }
            }
            """;

        var thread = JsonSerializer.Deserialize<SessionWireThread>(json, SessionWireJsonOptions.Default);

        Assert.NotNull(thread?.Configuration?.Reasoning);
        Assert.True(thread!.Configuration!.Reasoning!.Enabled);
        Assert.Equal(ModelReasoningEffort.Medium, thread.Configuration.Reasoning.Effort);
        Assert.Equal(ReasoningOutput.Full, thread.Configuration.Reasoning.Output);
    }

    [Fact]
    public void ToWire_ToolExecutionItem_SerializesPayloadKindAndShape()
    {
        var item = new SessionItem
        {
            Id = "item_1",
            TurnId = "turn_1",
            Type = ItemType.ToolExecution,
            Status = ItemStatus.Completed,
            CreatedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 0, TimeSpan.Zero),
            CompletedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 1, TimeSpan.Zero),
            Payload = new ToolExecutionPayload
            {
                CallId = "call_1",
                ToolName = "ListAgents",
                Status = "completed",
                Success = true,
                DurationMs = 1000,
                ResultPreview = "agent done"
            }
        };

        var wire = item.ToWire();
        Assert.Equal("toolExecution", wire.PayloadKind);

        var payloadJson = System.Text.Json.JsonSerializer.Serialize(
            wire.Payload, SessionWireJsonOptions.Default);
        using var doc = System.Text.Json.JsonDocument.Parse(payloadJson);
        var root = doc.RootElement;
        Assert.Equal("call_1", root.GetProperty("callId").GetString());
        Assert.Equal("ListAgents", root.GetProperty("toolName").GetString());
        Assert.Equal("completed", root.GetProperty("status").GetString());
        Assert.True(root.GetProperty("success").GetBoolean());
        Assert.Equal(1000, root.GetProperty("durationMs").GetInt64());
        Assert.Equal("agent done", root.GetProperty("resultPreview").GetString());
    }

    [Fact]
    public void ToWire_AsyncQuestionMessage_SerializesQuestions()
    {
        var item = new SessionItem
        {
            Id = "item_1",
            TurnId = "turn_1",
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = new DateTimeOffset(2026, 11, 29, 10, 0, 0, TimeSpan.Zero),
            Payload = new AgentMessagePayload
            {
                Text = "Stop Play Mode?\n- Yes\n- Later\n\nOutline color?",
                DeliveryMode = "async",
                Questions =
                [
                    new AsyncUserInputQuestion { Title = "Stop Play Mode?", Options = ["Yes", "Later"] },
                    new AsyncUserInputQuestion { Title = "Outline color?" }
                ]
            }
        };

        var wire = item.ToWire();
        Assert.Equal("agentMessage", wire.PayloadKind);
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(wire.Payload, SessionWireJsonOptions.Default));
        var questions = doc.RootElement.GetProperty("questions");
        Assert.Equal("async", doc.RootElement.GetProperty("deliveryMode").GetString());
        Assert.Equal("Stop Play Mode?", questions[0].GetProperty("title").GetString());
        Assert.Equal(["Yes", "Later"], questions[0].GetProperty("options").EnumerateArray().Select(option => option.GetString()));
        Assert.Equal("Outline color?", questions[1].GetProperty("title").GetString());
        Assert.False(questions[1].TryGetProperty("options", out _));
    }

    [Fact]
    public void ToWire_ImageGenerationItem_SerializesPayloadKindAndShape()
    {
        var item = new SessionItem
        {
            Id = "item_1",
            TurnId = "turn_1",
            Type = ItemType.ImageGeneration,
            Status = ItemStatus.Completed,
            CreatedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 0, TimeSpan.Zero),
            CompletedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 1, TimeSpan.Zero),
            Payload = new ImageGenerationPayload
            {
                CallId = "ig_1",
                Status = "completed",
                RevisedPrompt = "A red square",
                Result = "AQID",
                MediaType = "image/png",
                SavedPath = "<workspace>/.craft/generated_images/thread_1/ig_1.png"
            }
        };

        var wire = item.ToWire();
        Assert.Equal("imageGeneration", wire.PayloadKind);
        var wireJson = JsonSerializer.Serialize(wire, SessionWireJsonOptions.Default);
        Assert.Contains("\"type\":\"imageGeneration\"", wireJson, StringComparison.Ordinal);
        Assert.Contains("\"payloadKind\":\"imageGeneration\"", wireJson, StringComparison.Ordinal);

        var payloadJson = System.Text.Json.JsonSerializer.Serialize(
            wire.Payload, SessionWireJsonOptions.Default);
        using var doc = System.Text.Json.JsonDocument.Parse(payloadJson);
        var root = doc.RootElement;
        Assert.Equal("ig_1", root.GetProperty("callId").GetString());
        Assert.Equal("completed", root.GetProperty("status").GetString());
        Assert.Equal("A red square", root.GetProperty("revisedPrompt").GetString());
        Assert.Equal("AQID", root.GetProperty("result").GetString());
        Assert.Equal("image/png", root.GetProperty("mediaType").GetString());
        Assert.Equal("<workspace>/.craft/generated_images/thread_1/ig_1.png", root.GetProperty("savedPath").GetString());
    }

    [Fact]
    public void ToWire_WebSearchItem_SerializesNullActionAndResultsUntilCompleted()
    {
        var started = new SessionItem
        {
            Id = "item_1",
            TurnId = "turn_1",
            Type = ItemType.WebSearch,
            Status = ItemStatus.Started,
            CreatedAt = new DateTimeOffset(2026, 10, 16, 10, 0, 0, TimeSpan.Zero),
            Payload = new WebSearchPayload
            {
                CallId = "ws_1",
                Arguments = new System.Text.Json.Nodes.JsonObject { ["search_query"] = new System.Text.Json.Nodes.JsonArray() }
            }
        };
        var completed = new SessionItem
        {
            Id = "item_1",
            TurnId = "turn_1",
            Type = ItemType.WebSearch,
            Status = ItemStatus.Completed,
            CreatedAt = started.CreatedAt,
            Payload = new WebSearchPayload
            {
                CallId = "ws_1",
                Status = "completed",
                Query = "a ...",
                Action = new System.Text.Json.Nodes.JsonObject
                {
                    ["type"] = "search",
                    ["query"] = null,
                    ["queries"] = new System.Text.Json.Nodes.JsonArray("a", "b")
                },
                Results = [new System.Text.Json.Nodes.JsonObject { ["url"] = "https://example.com" }],
                Arguments = new System.Text.Json.Nodes.JsonObject(),
                Output = "model text"
            }
        };

        var startedWire = started.ToWire();
        var completedWire = completed.ToWire();

        Assert.Equal("webSearch", startedWire.PayloadKind);
        Assert.Equal(
            """{"callId":"ws_1","status":"inProgress","query":"","action":null,"results":null,"arguments":{"search_query":[]}}""",
            JsonSerializer.Serialize(startedWire.Payload, startedWire.Payload!.GetType(), SessionWireJsonOptions.Default));
        Assert.Equal(
            """{"callId":"ws_1","status":"completed","query":"a ...","action":{"type":"search","query":null,"queries":["a","b"]},"results":[{"url":"https://example.com"}],"arguments":{},"output":"model text"}""",
            JsonSerializer.Serialize(completedWire.Payload, completedWire.Payload!.GetType(), SessionWireJsonOptions.Default));
    }

    private static SessionThread BuildThread(TurnStatus turnStatus)
    {
        var completedAt = turnStatus is TurnStatus.Completed or TurnStatus.Failed or TurnStatus.Cancelled
            ? new DateTimeOffset(2026, 5, 4, 10, 1, 0, TimeSpan.Zero)
            : (DateTimeOffset?)null;
        return new SessionThread
        {
            Id = "thread_1",
            WorkspacePath = "/workspace",
            OriginChannel = "dotcraft-desktop",
            Status = ThreadStatus.Active,
            CreatedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 0, TimeSpan.Zero),
            LastActiveAt = new DateTimeOffset(2026, 5, 4, 10, 1, 0, TimeSpan.Zero),
            Turns =
            [
                new SessionTurn
                {
                    Id = "turn_1",
                    ThreadId = "thread_1",
                    Status = turnStatus,
                    StartedAt = new DateTimeOffset(2026, 5, 4, 10, 0, 0, TimeSpan.Zero),
                    CompletedAt = completedAt
                }
            ]
        };
    }
}
