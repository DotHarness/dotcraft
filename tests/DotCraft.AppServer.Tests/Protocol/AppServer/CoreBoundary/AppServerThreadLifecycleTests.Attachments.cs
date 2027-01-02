using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Sessions;
using Xunit;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerThreadLifecycleTests
{
    [Fact]
    public async Task ThreadAttachmentList_ReturnsUniqueAssociationsWithoutCommandOutput()
    {
        const string linked = "https://github.com/example/project/pull/7";
        const string created = "https://git.example.org/group/project/-/merge_requests/12";
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        AddCompletedTurn(thread, "turn_001", $"{linked} {linked}");
        var turn = thread.Turns[0];
        AddItem(turn, "call", ItemType.ToolCall, new ToolCallPayload
        {
            CallId = "create", ToolName = "Exec", ProviderFlatName = "Exec",
            Arguments = new JsonObject { ["command"] = "glab mr create" }
        });
        AddItem(turn, "result", ItemType.ToolResult, new ToolResultPayload
        {
            CallId = "create", ToolName = "Exec", ProviderFlatName = "Exec",
            Success = true, Result = "command output\n" + created
        });
        await _h.Service.SeedThreadAsync(thread);

        var result = await ReadRetrievalAsync("thread/attachment/list", new { threadId = thread.Id });
        Assert.Equal(JsonValueKind.Null, result.GetProperty("nextCursor").ValueKind);
        var entries = result.GetProperty("data").EnumerateArray()
            .ToDictionary(entry => entry.GetProperty("payload").GetProperty("url").GetString()!);
        Assert.Equal(2, entries.Count);
        Assert.All(entries.Values, entry =>
        {
            Assert.True(Guid.TryParse(entry.GetProperty("id").GetString(), out _));
            Assert.Equal("pull_request", entry.GetProperty("attachmentType").GetString());
        });
        Assert.Equal(turn.StartedAt.ToUnixTimeSeconds(), entries[linked].GetProperty("createdAt").GetInt64());
        Assert.Equal("""["github.com","example","project",7]""", entries[linked].GetProperty("identityKey").GetString());
        Assert.Equal("""["git.example.org","group","project",12]""", entries[created].GetProperty("identityKey").GetString());
        Assert.DoesNotContain("glab mr create", result.GetRawText());
        Assert.DoesNotContain("command output", result.GetRawText());
    }

    [Fact]
    public async Task ThreadAttachmentList_ClampsAndContinuesWithinOneTimestamp()
    {
        const string method = Methods.ThreadAttachmentList;
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        var threadId = thread.Id;
        AddCompletedTurn(thread, "turn_links", string.Join(" ", Enumerable.Range(1, 101)
            .Select(number => $"https://github.com/example/project/pull/{number}")));
        await _h.Service.SeedThreadAsync(thread);

        var first = await ReadRetrievalAsync(method, new { threadId });
        Assert.Equal(25, first.GetProperty("data").GetArrayLength());
        var single = await ReadRetrievalAsync(method, new { threadId, limit = 0 });
        var anchor = Assert.Single(single.GetProperty("data").EnumerateArray());
        var cursor = single.GetProperty("nextCursor").GetString();
        Assert.Equal($"{threadId}|{anchor.GetProperty("createdAt").GetInt64()}|{anchor.GetProperty("id").GetString()}", cursor);

        var large = await ReadRetrievalAsync(method, new { threadId, limit = uint.MaxValue });
        Assert.Equal(100, large.GetProperty("data").GetArrayLength());
        var rest = await ReadRetrievalAsync(method, new { threadId, cursor, limit = 100 });
        Assert.Equal(JsonValueKind.Null, rest.GetProperty("nextCursor").ValueKind);
        var ids = rest.GetProperty("data").EnumerateArray().Prepend(anchor)
            .Select(entry => entry.GetProperty("id").GetString()!).ToArray();
        Assert.Equal(101, ids.Length);
        Assert.Equal(ids.Distinct().Order(StringComparer.Ordinal), ids);
    }

    [Fact]
    public async Task ThreadAttachmentList_RejectsMalformedAndCrossThreadCursors()
    {
        const string method = Methods.ThreadAttachmentList;
        var thread = await _h.Service.CreateThreadAsync(_h.Identity);
        var threadId = thread.Id;
        var id = Guid.NewGuid();
        await AssertInvalidParamsAsync(method, new { threadId = " " });
        await AssertInvalidParamsAsync(method, new { threadId, limit = -1 });
        await AssertInvalidParamsAsync(method, new { threadId, cursor = "" });
        await AssertInvalidParamsAsync(method, new { threadId, cursor = $"other|1|{id}" });
        await AssertInvalidParamsAsync(method, new { threadId, cursor = $"{threadId}|bad|{id}" });
        await AssertInvalidParamsAsync(method, new { threadId, cursor = $"{threadId}|1|bad" });
        await AssertInvalidParamsAsync(method, new { threadId, cursor = $"{threadId}|1|{id}|extra" });
    }
}
