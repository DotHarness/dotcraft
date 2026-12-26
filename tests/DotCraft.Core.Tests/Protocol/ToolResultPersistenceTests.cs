using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Persistence;
using DotCraft.Plugins;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ToolResultPersistenceTests
{
    [Fact]
    public async Task IdenticalText_IsStoredOnceAndSharedOnReplayAndHistoryReads()
    {
        var text = new string('a', 2047) + "\U0001F680\r\n\"\\" + new string('b', 48 * 1024);
        var item = ResultItem(new ToolResultPayload
        {
            CallId = "call_1",
            ToolName = "Read",
            ProviderFlatName = "Read",
            Result = text,
            ContentItems = [new() { Text = new string(text.AsSpan()) }],
            StructuredContent = new JsonObject { ["count"] = 1 },
            Meta = new JsonObject { ["source"] = "fixture" },
            Success = true
        });
        var expected = JsonSerializer.Serialize(item.AsToolResult, JsonSerializerOptions.Web);
        var thread = new SessionThread { Id = "thread_result", Status = ThreadStatus.Active };
        thread.Turns.Add(new SessionTurn
        {
            Id = item.TurnId, ThreadId = thread.Id, Status = TurnStatus.Completed, Items = [item]
        });

        var directory = Directory.CreateTempSubdirectory();
        try
        {
            using var database = new WorkspaceStateDatabase(directory.FullName);
            await using var store = new ThreadStore(directory.FullName, database);
            await store.SaveThreadAsync(thread);

            var rollout = new ThreadRolloutStore(directory.FullName);
            var json = await File.ReadAllTextAsync(rollout.ResolveExistingPath(thread.Id)!);
            Assert.Equal(1, json.AsSpan().Count(JsonSerializer.Serialize(text).AsSpan()));

            var replay = await rollout.LoadThreadAsync(thread.Id);
            var page = await store.ListThreadItemsAsync(thread.Id, null, null, 1, ThreadHistorySortDirection.Ascending);
            var replayed = Assert.Single(Assert.Single(replay!.Turns).Items);
            var projected = Assert.Single(page.Data).Item;
            foreach (var restored in new[] { replayed, projected })
            {
                var result = Assert.IsType<ToolResultPayload>(restored.Payload);
                Assert.Same(result.Result, Assert.Single(result.ContentItems!).Text);
                Assert.Equal(expected, JsonSerializer.Serialize(result, SessionJsonOptions.Default));
            }

            var wire = JsonSerializer.SerializeToElement(projected.ToWire(), SessionWireJsonOptions.Default);
            var payload = wire.GetProperty("payload");
            Assert.Equal(text, payload.GetProperty("result").GetString());
            Assert.Equal(text, payload.GetProperty("contentItems")[0].GetProperty("text").GetString());
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    [Fact]
    public void PayloadBeforeType_UsesOnlyTheItemDiscriminatorAndMarker()
    {
        const string json = """
            {
              "payload": {
                "providerFlatName": "Read",
                "result": "body",
                "structuredContent": { "type": "AgentMessage", "contentFromResult": false }
              },
              "contentFromResult": true,
              "status": "completed",
              "Type": "toolResult"
            }
            """;

        var item = JsonSerializer.Deserialize<SessionItem>(json, SessionJsonOptions.Default)!;
        var result = Assert.IsType<ToolResultPayload>(item.Payload);

        Assert.Equal(ItemStatus.Completed, item.Status);
        Assert.Equal("body", result.Result);
        Assert.Same(result.Result, Assert.Single(result.ContentItems!).Text);
        Assert.Equal("AgentMessage", result.StructuredContent!["type"]!.GetValue<string>());
    }

    [Fact]
    public void AdjacentItems_KeepEmptyFieldsAndNullPayloadDistinct()
    {
        const string json = """
            [
              { "id": null, "status": "", "createdAt": "", "completedAt": null, "freeformCall": null,
                "payload": { "text": "answer" }, "type": "AgentMessage" },
              { "type": "ToolResult", "payload": null }
            ]
            """;

        var items = JsonSerializer.Deserialize<SessionItem[]>(json, SessionJsonOptions.Default)!;

        Assert.Equal("answer", items[0].AsAgentMessage!.Text);
        Assert.Empty(items[0].Id);
        Assert.Empty(items[0].TurnId);
        Assert.Equal(ItemStatus.Started, items[0].Status);
        Assert.Equal(default, items[0].CreatedAt);
        Assert.Null(items[0].CompletedAt);
        Assert.False(items[0].FreeformCall);
        Assert.Equal(ItemType.ToolResult, items[1].Type);
        Assert.Null(items[1].Payload);
    }

    [Fact]
    public void MissingContent_IsNotInferredFromFallback()
    {
        const string json = """{"type":"ToolResult","payload":{"providerFlatName":"Read","result":"body"}}""";
        var result = JsonSerializer.Deserialize<SessionItem>(json, SessionJsonOptions.Default)!.AsToolResult!;

        Assert.Equal("body", result.Result);
        Assert.Null(result.ContentItems);
    }

    [Fact]
    public void DistinctOrAnnotatedContent_RoundTripsUnchanged()
    {
        var plain = new PluginFunctionContentItem { Text = "body" };
        IReadOnlyList<PluginFunctionContentItem>?[] cases =
        [
            null,
            [],
            [new()],
            [plain with { Text = "Body" }],
            [plain, new() { Type = "image", DataBase64 = "AQ==" }],
            [plain with { Type = "image" }],
            [plain with { DataBase64 = "AQ==" }],
            [plain with { MediaType = "text/plain" }],
            [plain with { Url = "https://example.org/image" }],
            [plain with { ImageRef = new ThreadImageReference("turn_001", "item_001", 0, "image/png") }]
        ];

        foreach (var content in cases)
        {
            var item = ResultItem(new ToolResultPayload { Result = "body", ContentItems = content });
            var json = JsonSerializer.Serialize(item, SessionJsonOptions.Default);
            var restored = JsonSerializer.Deserialize<SessionItem>(json, SessionJsonOptions.Default)!.AsToolResult!;

            Assert.Equal("body", restored.Result);
            Assert.Equal(content, restored.ContentItems);
        }
    }

    private static SessionItem ResultItem(ToolResultPayload payload) => new()
    {
        Id = "item_001",
        TurnId = "turn_001",
        Type = ItemType.ToolResult,
        Status = ItemStatus.Completed,
        Payload = payload
    };
}
