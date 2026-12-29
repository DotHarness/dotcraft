using System.Text;
using DotCraft.Persistence;
using DotCraft.Sessions;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class ThreadHistoryProjectionTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "ThreadHistoryProjectionTests_" + Guid.NewGuid().ToString("N")[..8]);
    private readonly ThreadStore _store;

    public ThreadHistoryProjectionTests()
    {
        Directory.CreateDirectory(_root);
        _store = new ThreadStore(_root);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); }
        catch { }
    }

    [Fact]
    public void WorkspaceSchema_CreatesHistoryProjectionWithoutLegacySessionBlob()
    {
        using var connection = new WorkspaceStateDatabase(_root).OpenConnection();
        var tables = ReadNames(connection, "table");
        var indexes = ReadNames(connection, "index");

        Assert.Contains("thread_history_projection_state", tables);
        Assert.Contains("thread_turns", tables);
        Assert.Contains("thread_items", tables);
        Assert.DoesNotContain("thread_sessions", tables);
        Assert.Contains("idx_thread_turns_rollout_ordinal", indexes);
        Assert.Contains("idx_thread_items_rollout_ordinal", indexes);
        Assert.Contains("idx_thread_items_turn_rollout_ordinal", indexes);
        Assert.Contains("idx_thread_items_unfinished_commands", indexes);
    }

    [Fact]
    public async Task HistoryPages_AreBoundedOrderedAndProviderNeutral()
    {
        var thread = CreateThread(turnCount: 2, itemsPerTurn: 3);
        await _store.SaveThreadAsync(thread);

        var snapshot = await _store.ReadThreadSnapshotAsync(thread.Id);
        Assert.Empty(snapshot.Thread.Turns);

        var newestTurn = await _store.ListThreadTurnsAsync(
            thread.Id, null, 1, ThreadHistorySortDirection.Descending);
        Assert.Equal("turn_002", Assert.Single(newestTurn.Data).Id);
        Assert.NotNull(newestTurn.NextCursor);
        var olderTurn = await _store.ListThreadTurnsAsync(
            thread.Id, newestTurn.NextCursor, 1, ThreadHistorySortDirection.Descending);
        Assert.Equal("turn_001", Assert.Single(olderTurn.Data).Id);
        Assert.Null(olderTurn.NextCursor);

        var newestItems = await _store.ListThreadItemsAsync(
            thread.Id, null, null, 2, ThreadHistorySortDirection.Descending);
        Assert.Equal(["item_002_003", "item_002_002"], newestItems.Data.Select(entry => entry.Item.Id));
        Assert.NotNull(newestItems.NextCursor);

        var turnItems = await _store.ListThreadItemsAsync(
            thread.Id, "turn_001", null, 10, ThreadHistorySortDirection.Ascending);
        Assert.Equal(3, turnItems.Data.Count);
        Assert.All(turnItems.Data, entry => Assert.Equal("turn_001", entry.TurnId));
    }

    [Fact]
    public async Task BackwardsCursor_IncludesFirstRowInEitherDirection()
    {
        var thread = CreateThread(turnCount: 4, itemsPerTurn: 1);
        await _store.SaveThreadAsync(thread);

        var newest = await _store.ListThreadTurnsAsync(
            thread.Id, null, 2, ThreadHistorySortDirection.Descending);
        var older = await _store.ListThreadTurnsAsync(
            thread.Id, newest.NextCursor, 2, ThreadHistorySortDirection.Descending);
        Assert.Equal(["turn_002", "turn_001"], older.Data.Select(turn => turn.Id));

        var towardOldest = await _store.ListThreadTurnsAsync(
            thread.Id, older.BackwardsCursor, 10, ThreadHistorySortDirection.Descending);
        Assert.Equal(["turn_002", "turn_001"], towardOldest.Data.Select(turn => turn.Id));
        var towardNewest = await _store.ListThreadTurnsAsync(
            thread.Id, older.BackwardsCursor, 10, ThreadHistorySortDirection.Ascending);
        Assert.Equal(["turn_002", "turn_003", "turn_004"], towardNewest.Data.Select(turn => turn.Id));

        var pastNewest = await _store.ListThreadTurnsAsync(
            thread.Id, newest.BackwardsCursor!.Value with { Inclusive = false }, 10, ThreadHistorySortDirection.Ascending);
        Assert.Empty(pastNewest.Data);
        Assert.Null(pastNewest.BackwardsCursor);
    }

    [Fact]
    public async Task MissingOrCorruptProjection_RebuildsFromCanonicalRollout()
    {
        var thread = CreateThread(turnCount: 2, itemsPerTurn: 2);
        await _store.SaveThreadAsync(thread);

        using (var connection = new WorkspaceStateDatabase(_root).OpenConnection())
        {
            using var corrupt = connection.CreateCommand();
            corrupt.CommandText = "UPDATE thread_history_projection_state SET thread_snapshot_json = 'not-json' WHERE thread_id = $thread_id";
            corrupt.Parameters.AddWithValue("$thread_id", thread.Id);
            corrupt.ExecuteNonQuery();
        }

        var rebuilt = await _store.ListThreadTurnsAsync(
            thread.Id, null, 10, ThreadHistorySortDirection.Ascending);
        Assert.Equal(["turn_001", "turn_002"], rebuilt.Data.Select(turn => turn.Id));

        using (var connection = new WorkspaceStateDatabase(_root).OpenConnection())
        {
            using var remove = connection.CreateCommand();
            remove.CommandText = "DELETE FROM thread_history_projection_state WHERE thread_id = $thread_id; DELETE FROM thread_turns WHERE thread_id = $thread_id;";
            remove.Parameters.AddWithValue("$thread_id", thread.Id);
            remove.ExecuteNonQuery();
        }

        var items = await _store.ListThreadItemsAsync(
            thread.Id, null, null, 20, ThreadHistorySortDirection.Ascending);
        Assert.Equal(4, items.Data.Count);
    }

    [Fact]
    public async Task CurrentHistoryReads_DoNotWaitOnAnOpenWrite()
    {
        var thread = CreateThread(turnCount: 2, itemsPerTurn: 2);
        await _store.SaveThreadAsync(thread);
        await _store.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Ascending);

        using var gate = await ThreadRolloutWriteGate.AcquireAsync(_root, thread.Id);
        using var connection = new WorkspaceStateDatabase(_root).OpenConnection();
        using var write = connection.BeginTransaction();
        using (var touch = connection.CreateCommand())
        {
            touch.Transaction = write;
            touch.CommandText = "UPDATE thread_items SET user_text = user_text WHERE thread_id = $thread_id";
            touch.Parameters.AddWithValue("$thread_id", thread.Id);
            touch.ExecuteNonQuery();
        }

        var reads = Task.WhenAll(
            _store.ReadThreadSnapshotAsync(thread.Id),
            _store.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Descending),
            _store.ListThreadSummariesAsync(thread.Id, null, 10, ThreadHistorySortDirection.Descending, []),
            _store.ListThreadItemsAsync(thread.Id, "turn_002", null, 10, ThreadHistorySortDirection.Ascending));

        Assert.Same(reads, await Task.WhenAny(reads, Task.Delay(TimeSpan.FromSeconds(5))));
        var items = await _store.ListThreadItemsAsync(thread.Id, "turn_002", null, 10, ThreadHistorySortDirection.Ascending);
        Assert.Equal(2, items.Data.Count);
    }

    [Fact]
    public async Task CommittedHistoryReads_DoNotWaitOnAnOpenWriteWhenRolloutGrows()
    {
        var thread = CreateThread(turnCount: 2, itemsPerTurn: 2);
        await _store.SaveThreadAsync(thread);
        await _store.FlushAndCloseAsync();
        await _store.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Ascending);

        var rolloutPath = new ThreadRolloutStore(_root).ResolveExistingPath(thread.Id)!;
        using var gate = await ThreadRolloutWriteGate.AcquireAsync(_root, thread.Id);
        const string record = "{\"kind\":\"provider_history_items_appended\",\"timestamp\":\"2026-01-01T00:00:10Z\","
            + "\"providerHistoryItemsAppended\":{\"items\":\"in-flight\"}}";
        await File.AppendAllTextAsync(rolloutPath, record + "\n", new UTF8Encoding(false));

        var reads = Task.WhenAll(
            _store.ReadThreadSnapshotAsync(thread.Id),
            _store.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Descending),
            _store.ListThreadSummariesAsync(thread.Id, null, 10, ThreadHistorySortDirection.Descending, []),
            _store.ListThreadItemsAsync(thread.Id, "turn_002", null, 10, ThreadHistorySortDirection.Ascending));

        Assert.Same(reads, await Task.WhenAny(reads, Task.Delay(TimeSpan.FromSeconds(5))));
        var turns = await _store.ListThreadTurnsAsync(thread.Id, null, 10, ThreadHistorySortDirection.Ascending);
        Assert.Equal(["turn_001", "turn_002"], turns.Data.Select(static turn => turn.Id));
    }

    [Fact]
    public async Task ReadUnfinishedCommandItems_ReturnsOnlyNonCompletedCommands()
    {
        var thread = CreateThread(turnCount: 1, itemsPerTurn: 1);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = "cmd_done",
            TurnId = turn.Id,
            Type = ItemType.CommandExecution,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt.AddMilliseconds(2),
            CompletedAt = turn.StartedAt.AddMilliseconds(3),
            Payload = new CommandExecutionPayload { Command = "echo done", ExitCode = 0 }
        });
        turn.Items.Add(new SessionItem
        {
            Id = "cmd_running",
            TurnId = turn.Id,
            Type = ItemType.CommandExecution,
            Status = ItemStatus.Streaming,
            CreatedAt = turn.StartedAt.AddMilliseconds(4),
            Payload = new CommandExecutionPayload { Command = "sleep 5" }
        });
        turn.Items.Add(new SessionItem
        {
            Id = "msg_running",
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Streaming,
            CreatedAt = turn.StartedAt.AddMilliseconds(5),
            Payload = new AgentMessagePayload { Text = "thinking" }
        });
        await _store.SaveThreadAsync(thread);

        var unfinished = await _store.ReadUnfinishedCommandItemsAsync(thread.Id);
        Assert.Equal(["cmd_running"], unfinished.Select(static entry => entry.Item.Id));
    }

    [Fact]
    public async Task ReadUnfinishedCommandItemsAsync_RepairsMalformedItemJsonWithoutBlockingWorkspaceOpen()
    {
        var thread = CreateThread(turnCount: 1, itemsPerTurn: 1);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = "cmd_running",
            TurnId = turn.Id,
            Type = ItemType.CommandExecution,
            Status = ItemStatus.Streaming,
            CreatedAt = turn.StartedAt.AddMilliseconds(3),
            Payload = new CommandExecutionPayload { Command = "sleep 5" }
        });
        await _store.SaveThreadAsync(thread);

        using (var connection = new WorkspaceStateDatabase(_root).OpenConnection())
        {
            using var corrupt = connection.CreateCommand();
            corrupt.CommandText = """
                DROP INDEX IF EXISTS idx_thread_items_unfinished_commands;
                UPDATE thread_items SET item_json = '{malformed' WHERE thread_id = $thread_id AND item_id = 'cmd_running';
                """;
            corrupt.Parameters.AddWithValue("$thread_id", thread.Id);
            corrupt.ExecuteNonQuery();
        }

        using (var reopened = new WorkspaceStateDatabase(_root).OpenConnection())
        {
            Assert.Contains("idx_thread_items_unfinished_commands", ReadNames(reopened, "index"));
        }

        var unfinished = await _store.ReadUnfinishedCommandItemsAsync(thread.Id);
        Assert.Equal(["cmd_running"], unfinished.Select(static entry => entry.Item.Id));
    }

    [Fact]
    public async Task RolloutImageBlob_DeduplicatesExternalizedImagesAndRehydratesModelHistory()
    {
        var imageBase64 = Convert.ToBase64String(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4 });
        var thread = CreateThread(turnCount: 1, itemsPerTurn: 1);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = "img_gen_1",
            TurnId = turn.Id,
            Type = ItemType.ImageGeneration,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt.AddMilliseconds(2),
            Payload = new ImageGenerationPayload
            {
                CallId = "call_img_1",
                Status = "completed",
                Result = imageBase64,
                MediaType = "image/png"
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = "tool_call_1",
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt.AddMilliseconds(3),
            Payload = new ToolCallPayload
            {
                CallId = "call_tool_1",
                ToolName = "Screenshot",
                ProviderFlatName = "Screenshot"
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = "tool_result_1",
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt.AddMilliseconds(4),
            Payload = new ToolResultPayload
            {
                CallId = "call_tool_1",
                ToolName = "Screenshot",
                ProviderFlatName = "Screenshot",
                Success = true,
                ContentItems =
                [
                    new DotCraft.Plugins.PluginFunctionContentItem
                    {
                        Type = "image",
                        DataBase64 = imageBase64,
                        MediaType = "image/png"
                    }
                ]
            }
        });
        await _store.SaveThreadAsync(thread);
        var messages = ThreadStore.BuildModelVisibleHistoryFromTurn(turn, _store.BlobStore);
        await _store.AppendModelHistoryAsync(thread.Id, messages, turn.Id);
        await _store.FlushAndCloseAsync();

        var rolloutPath = new ThreadRolloutStore(_root).ResolveExistingPath(thread.Id)!;
        var rolloutText = await File.ReadAllTextAsync(rolloutPath);
        Assert.DoesNotContain(imageBase64, rolloutText, StringComparison.Ordinal);
        Assert.Contains(RolloutImageBlobStore.RefPrefix, rolloutText, StringComparison.Ordinal);

        var blobsDir = Path.Combine(_root, "attachments", "blobs");
        Assert.Single(Directory.GetFiles(blobsDir, "*.blob", SearchOption.AllDirectories));

        var genImage = await _store.ReadThreadImageAsync(thread.Id, turn.Id, "img_gen_1", 0);
        Assert.NotNull(genImage);
        Assert.Equal(imageBase64, genImage.DataBase64);
        Assert.Equal("image/png", genImage.MediaType);

        var toolImage = await _store.ReadThreadImageAsync(thread.Id, turn.Id, "tool_result_1", 0);
        Assert.NotNull(toolImage);
        Assert.Equal(imageBase64, toolImage.DataBase64);

        var reloaded = await _store.LoadThreadAsync(thread.Id);
        Assert.NotNull(reloaded);
        var replay = await new SessionModelHistoryReader().ReplayAsync(rolloutPath, reloaded!.Turns);
        Assert.Empty(replay.FallbackTurnIds!);
        Assert.Equal(0, replay.RejectedRecords);
        AssertImages(replay.Messages);
        AssertImages(ThreadStore.BuildModelVisibleHistoryFromTurn(reloaded.Turns[0], _store.BlobStore));

        void AssertImages(IReadOnlyList<ChatMessage> history)
        {
            var dataContents = history.SelectMany(m => m.Contents)
                .OfType<FunctionResultContent>()
                .SelectMany(r => r.Result as IEnumerable<AIContent> ?? [])
                .OfType<DataContent>()
                .ToList();
            Assert.Equal(2, dataContents.Count);
            Assert.All(dataContents, content => Assert.Equal(Convert.FromBase64String(imageBase64), content.Data.ToArray()));
        }
    }

    [Fact]
    public async Task ProviderHistoryPayload_IsSkippedWithoutEnteringProjection()
    {
        var thread = CreateThread(turnCount: 1, itemsPerTurn: 1);
        await _store.SaveThreadAsync(thread);
        await _store.FlushAndCloseAsync();
        var rolloutPath = new ThreadRolloutStore(_root).ResolveExistingPath(thread.Id)!;
        const string protectedMarker = "provider-secret-marker";
        var record = "{\"kind\":\"provider_history_items_appended\",\"timestamp\":\"2026-01-01T00:00:10Z\","
            + "\"providerHistoryItemsAppended\":{\"items\":\"" + protectedMarker + "\"}}";
        await File.AppendAllTextAsync(rolloutPath, record + "\n", new UTF8Encoding(false));

        var page = await _store.ListThreadItemsAsync(
            thread.Id, null, null, 10, ThreadHistorySortDirection.Ascending);
        Assert.Single(page.Data);

        using var connection = new WorkspaceStateDatabase(_root).OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT projected_rollout_offset, thread_snapshot_json, persisted_runtime_json
            FROM thread_history_projection_state WHERE thread_id = $thread_id
            """;
        command.Parameters.AddWithValue("$thread_id", thread.Id);
        using var reader = command.ExecuteReader();
        Assert.True(reader.Read());
        Assert.Equal(new FileInfo(rolloutPath).Length, reader.GetInt64(0));
        Assert.DoesNotContain(protectedMarker, reader.GetString(1), StringComparison.Ordinal);
        Assert.DoesNotContain(protectedMarker, reader.GetString(2), StringComparison.Ordinal);
    }

    private static SessionThread CreateThread(int turnCount, int itemsPerTurn)
    {
        var createdAt = DateTimeOffset.Parse("2026-01-01T00:00:00Z");
        var thread = new SessionThread
        {
            Id = "thread_history_fixture",
            WorkspacePath = "/workspace/sample",
            OriginChannel = "test",
            Source = ThreadSource.User(),
            Status = ThreadStatus.Active,
            CreatedAt = createdAt,
            LastActiveAt = createdAt,
            HistoryMode = HistoryMode.Server
        };
        for (var turnIndex = 1; turnIndex <= turnCount; turnIndex++)
        {
            var turnId = $"turn_{turnIndex:000}";
            var turn = new SessionTurn
            {
                Id = turnId,
                ThreadId = thread.Id,
                Status = TurnStatus.Completed,
                StartedAt = createdAt.AddSeconds(turnIndex),
                CompletedAt = createdAt.AddSeconds(turnIndex).AddMilliseconds(500)
            };
            for (var itemIndex = 1; itemIndex <= itemsPerTurn; itemIndex++)
            {
                var item = new SessionItem
                {
                    Id = $"item_{turnIndex:000}_{itemIndex:000}",
                    TurnId = turnId,
                    Type = itemIndex == 1 ? ItemType.UserMessage : ItemType.AgentMessage,
                    Status = ItemStatus.Completed,
                    CreatedAt = turn.StartedAt.AddMilliseconds(itemIndex),
                    CompletedAt = turn.StartedAt.AddMilliseconds(itemIndex + 1),
                    Payload = itemIndex == 1
                        ? new UserMessagePayload { Text = $"User {turnIndex}" }
                        : new AgentMessagePayload { Text = $"Agent {turnIndex}.{itemIndex}" }
                };
                turn.Items.Add(item);
                turn.Input ??= itemIndex == 1 ? item : null;
            }
            thread.Turns.Add(turn);
            thread.LastActiveAt = turn.CompletedAt!.Value;
        }
        return thread;
    }

    private static HashSet<string> ReadNames(SqliteConnection connection, string type)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT name FROM sqlite_master WHERE type = $type";
        command.Parameters.AddWithValue("$type", type);
        using var reader = command.ExecuteReader();
        var names = new HashSet<string>(StringComparer.Ordinal);
        while (reader.Read())
            names.Add(reader.GetString(0));
        return names;
    }
}
