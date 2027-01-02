using System.Text.Json.Nodes;
using DotCraft.Persistence;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class ThreadHistoryProjectionTests
{
    private const string Pull = "https://github.com/example/app/pull/7";
    private const string Merge = "https://git.example.org/groups/team/app/-/merge_requests/13";

    [Fact]
    public async Task PullRequests_OnlySuccessfulCreatesAndExplicitMessagesSurviveProjection()
    {
        var thread = CreateThread(2, 0);
        var turn = thread.Turns[0];
        Add(turn, "trigger", ItemType.UserMessage, new UserMessagePayload { TriggerKind = "task", Text = Pull + "0" });
        Add(turn, "agent", ItemType.AgentMessage, new AgentMessagePayload { Phase = "commentary", Text = Pull + "1" });
        Add(turn, "direct", ItemType.ToolCall, Call("direct", "Exec") with
        {
            Arguments = new JsonObject { ["command"] = "gh pr create" }
        });
        Add(turn, "exit", ItemType.CommandExecution, new CommandExecutionPayload
        {
            CallId = "direct", Status = "failed", ExitCode = 1, AggregatedOutput = Pull + "7"
        });
        Add(turn, "direct-result", ItemType.ToolResult, Result("direct") with
        {
            ToolName = "Exec", Success = true, Result = Pull + "7"
        });
        AddCommand("listing", "gh pr list", Pull + "2");
        AddCommand("failed", "gh pr create", Pull + "3", 1);
        AddCommand("create", "gh pr create --fill", $"{Pull}\nRelated: {Pull}6");
        AddCommand("mr", "glab mr create", Merge);
        Add(turn, "reply", ItemType.AgentMessage, new AgentMessagePayload { Text = $"See [{Pull}4]({Pull}4)." });
        var other = thread.Turns[1];
        Add(other, "other", ItemType.CommandExecution, new CommandExecutionPayload
        {
            CallId = "create", Status = "completed", ExitCode = 0, AggregatedOutput = Pull + "5"
        });
        await _store.SaveThreadAsync(thread);

        var result = await _store.ListThreadAttachmentsAsync(thread.Id, null, 10);
        Assert.Equal([Merge, Pull, Pull + "4"], result.Data.Select(Url).Order(StringComparer.Ordinal));
        Assert.Contains(result.Data, link => link.IdentityKey == """["git.example.org","groups/team","app",13]""");

        void AddCommand(string id, string command, string output, int code = 0)
        {
            Add(turn, id, ItemType.ToolCall, Call(id, "Exec") with
            {
                Arguments = new JsonObject { ["command"] = command }
            });
            Add(turn, id + "-result", ItemType.ToolResult, Result(id) with
            {
                ToolName = "Exec",
                StructuredContent = new JsonObject { ["output"] = output, ["exitCode"] = code }
            });
        }
    }

    [Fact]
    public async Task PullRequests_RebuildOldProjectionsAndReadWithoutCommandPayloads()
    {
        var thread = CreateThread(1, 0);
        var turn = thread.Turns[0];
        Add(turn, "call", ItemType.ToolCall, Call("create", "Exec") with
        {
            Arguments = new JsonObject { ["command"] = "gh pr create" }
        });
        var item = Add(turn, "execution", ItemType.CommandExecution,
            new CommandExecutionPayload { CallId = "create" }, ItemStatus.Started);
        Add(turn, "result", ItemType.ToolResult, Result("create") with { ToolName = "Exec", Result = "running" });
        await _store.SaveThreadAsync(thread);
        Assert.Empty((await Read()).Data);
        item.Status = ItemStatus.Completed;
        item.Payload = new CommandExecutionPayload
        {
            CallId = "create", Status = "completed", ExitCode = 0, AggregatedOutput = Pull
        };
        await _store.AppendThreadChangesAsync(thread, [RolloutChangeRecords.ItemAppended(turn.Id, item)], false);
        Assert.Equal(Pull, Url(Assert.Single((await Read()).Data)));

        using var connection = new WorkspaceStateDatabase(_root).OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            DELETE FROM thread_item_attachments;
            UPDATE threads SET attachment_index_version = 0;
            """;
        command.ExecuteNonQuery();
        Assert.Equal(Pull, Url(Assert.Single((await Read()).Data)));
        var bytes = _store.ProjectedRolloutBytes;

        command.CommandText = "UPDATE thread_items SET item_json = 'not-json'";
        command.ExecuteNonQuery();
        Assert.Equal(Pull, Url(Assert.Single((await Read()).Data)));
        Assert.Equal(bytes, _store.ProjectedRolloutBytes);

        Task<ThreadAttachmentPage> Read() => _store.ListThreadAttachmentsAsync(thread.Id, null, 10);
    }

    [Fact]
    public async Task Attachments_OnlySurvivingTerminalItemsContributeAcrossReplacementAndRollback()
    {
        var thread = CreateThread(2, 0);
        var first = thread.Turns[0];
        var second = thread.Turns[1];
        Add(first, "user", ItemType.UserMessage, new UserMessagePayload { Text = Pull });
        Add(second, "user", ItemType.UserMessage, new UserMessagePayload { Text = Pull.Replace("example", "Example") + " " + Merge });
        second.Status = TurnStatus.Running;
        await _store.SaveThreadAsync(thread);
        var original = Assert.Single(await Read());
        Assert.Equal(Pull, Url(original));

        second.Status = TurnStatus.Completed;
        await _store.SaveTurnAsync(thread, second);
        var links = await Read();
        Assert.Equal(2, links.Count);
        var mergeId = Assert.Single(links, link => Url(link) == Merge).Id;
        second.Items[0].Payload = new UserMessagePayload { Text = Merge + " " + Pull + "2" };
        await _store.SaveTurnAsync(thread, second);
        Assert.Contains(await Read(), link => link.Id == mergeId);
        thread.Turns.RemoveAt(1);
        await _store.RollbackThreadAsync(thread, 1);
        Assert.Equal(original.Id, Assert.Single(await Read()).Id);

        async Task<IReadOnlyList<ThreadAttachment>> Read() =>
            (await _store.ListThreadAttachmentsAsync(thread.Id, null, 10)).Data;
    }

    private static string Url(ThreadAttachment attachment) => attachment.Payload.GetProperty("url").GetString()!;
}
