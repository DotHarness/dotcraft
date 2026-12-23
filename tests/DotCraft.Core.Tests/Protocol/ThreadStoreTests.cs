using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Context.Compaction;
using DotCraft.Plugins;
using DotCraft.Protocol;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.AI;
using DotCraft.Sessions;
using DynamicToolCallPayload = DotCraft.Sessions.DynamicToolCallPayload;
using QueuedTurnInput = DotCraft.Sessions.QueuedTurnInput;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using AgentMessagePayload = DotCraft.Sessions.AgentMessagePayload;
using ImageGenerationPayload = DotCraft.Sessions.ImageGenerationPayload;
using WebSearchPayload = DotCraft.Sessions.WebSearchPayload;
using McpToolCallPayload = DotCraft.Sessions.McpToolCallPayload;
using ReasoningContentPayload = DotCraft.Sessions.ReasoningContentPayload;
using SubAgentThreadSource = DotCraft.Sessions.SubAgentThreadSource;
using SystemNoticePayload = DotCraft.Sessions.SystemNoticePayload;
using ThreadSource = DotCraft.Sessions.ThreadSource;
using TokenUsageInfo = DotCraft.Sessions.TokenUsageInfo;
using ToolCallPayload = DotCraft.Sessions.ToolCallPayload;
using ToolPresentationPayload = DotCraft.Sessions.ToolPresentationPayload;
using ToolResultPayload = DotCraft.Sessions.ToolResultPayload;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;
using McpServerConfig = DotCraft.Mcp.McpServerConfig;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ThreadStoreTests : IDisposable
{
    private readonly string _root;
    private readonly ThreadStore _store;

    public ThreadStoreTests()
    {
        _root = Path.Combine(Path.GetTempPath(), "ThreadStoreTests_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_root);
        _store = new ThreadStore(_root);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); }
        catch { }
    }

    [Fact]
    public async Task SaveThread_ThenLoadThread_RoundTripsAndAppendsOneRecordPerRename()
    {
        Assert.Null(await _store.LoadThreadAsync("nonexistent_id"));
        var thread = CreateThread();
        thread.DisplayName = "First title";
        thread.Metadata["customKey"] = "test-value";
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var initialLineCount = File.ReadAllLines(path).Length;

        thread.DisplayName = "Updated title";
        await _store.SaveThreadAsync(thread);

        var loaded = await _store.LoadThreadAsync(thread.Id);
        Assert.NotNull(loaded);
        Assert.Equal(thread.Id, loaded.Id);
        Assert.Equal(thread.UserId, loaded.UserId);
        Assert.Equal(thread.OriginChannel, loaded.OriginChannel);
        Assert.Equal(thread.Status, loaded.Status);
        Assert.Equal(thread.HistoryMode, loaded.HistoryMode);
        Assert.Equal("Updated title", loaded.DisplayName);
        Assert.Equal("test-value", loaded.Metadata["customKey"]);
        Assert.Equal(initialLineCount + 1, File.ReadAllLines(path).Length);
    }

    [Fact]
    public async Task SaveThread_PersistsConfigurationAndChannelIdentityAndClearsRemovedMcpServers()
    {
        var attachments = new List<DotCraft.Memory.MemoryStoreAttachment>
        {
            new("org", "Organization", "What every Agent of the organization should know.", DotCraft.Memory.MemoryStoreAccess.ReadWrite),
            new("policy", "Policy", "Rules maintained by administrators.", DotCraft.Memory.MemoryStoreAccess.Read)
        };
        var thread = CreateThread();
        thread.HistoryMode = HistoryMode.Client;
        thread.ChannelContext = "group:42";
        thread.Configuration = new ThreadConfiguration
        {
            Mode = "plan",
            AgentProfileId = "reviewer",
            AgentProfileSource = "workspace",
            AgentProfileFingerprint = "sha256:abc",
            ToolPolicy = new ThreadToolPolicy { Allow = ["ReadFile"], Deny = ["WriteFile"] },
            McpServers = [new McpServerConfig { Name = "srv1", Transport = "http", Url = "http://localhost:3000" }],
            MemoryStores = attachments
        };
        await _store.SaveThreadAsync(thread);

        var loaded = Assert.IsType<SessionThread>(await new ThreadStore(_root).LoadThreadAsync(thread.Id));
        Assert.Equal(HistoryMode.Client, loaded.HistoryMode);
        Assert.Equal("group:42", loaded.ChannelContext);
        var config = Assert.IsType<ThreadConfiguration>(loaded.Configuration);
        Assert.Equal("plan", config.Mode);
        Assert.Equal("reviewer", config.AgentProfileId);
        Assert.Equal("workspace", config.AgentProfileSource);
        Assert.Equal("sha256:abc", config.AgentProfileFingerprint);
        Assert.Equal(["ReadFile"], config.ToolPolicy!.Allow!);
        Assert.Equal(["WriteFile"], config.ToolPolicy.Deny!);
        Assert.Equal("srv1", Assert.Single(config.McpServers!).Name);
        Assert.Equal(attachments, config.MemoryStores);

        thread.Configuration = new ThreadConfiguration { Mode = "agent", McpServers = null };
        thread.LastActiveAt = thread.LastActiveAt.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        var updated = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        Assert.Equal("agent", updated?.Configuration?.Mode);
        Assert.Null(updated?.Configuration?.McpServers);
    }

    [Fact]
    public async Task RolloutPaths_ForSanitizedNameCollisions_AreDistinct()
    {
        var first = CreateThread();
        first.Id = "a:b";
        var second = CreateThread();
        second.Id = "ab";

        await _store.SaveThreadAsync(first);
        await _store.SaveThreadAsync(second);

        var rolloutStore = new ThreadRolloutStore(_root);
        var firstPath = rolloutStore.GetExpectedPath(first.Id, archived: false);
        var secondPath = rolloutStore.GetExpectedPath(second.Id, archived: false);
        Assert.NotEqual(firstPath, secondPath);
        Assert.True(File.Exists(firstPath));
        Assert.True(File.Exists(secondPath));
        Assert.Equal(first.Id, (await _store.LoadThreadAsync(first.Id))?.Id);
        Assert.Equal(second.Id, (await _store.LoadThreadAsync(second.Id))?.Id);
    }

    [Fact]
    public async Task SaveThread_CompleteSubAgentSource_RoundTripsThroughRolloutAndIndex()
    {
        var thread = CreateThread();
        thread.OriginChannel = SubAgentThreadOrigin.ChannelName;
        thread.Source = ThreadSource.ForSubAgent(new SubAgentThreadSource
        {
            ParentThreadId = "thread_parent",
            ParentTurnId = "turn_parent",
            SpawnCallId = "call_spawn",
            RootThreadId = "thread_root",
            Depth = 3,
            AgentPath = "root/reviewer",
            TaskName = "review",
            AgentNickname = "reviewer",
            AgentRole = "critic",
            ForkTurns = "all"
        });

        await _store.SaveThreadAsync(thread);

        var loaded = Assert.IsType<SessionThread>(await _store.LoadThreadAsync(thread.Id));
        Assert.Equal(
            JsonSerializer.Serialize(thread.Source, SessionJsonOptions.Default),
            JsonSerializer.Serialize(loaded.Source, SessionJsonOptions.Default));
        var summary = Assert.Single(await _store.LoadIndexAsync(), item => item.Id == thread.Id);
        Assert.Equal(
            JsonSerializer.Serialize(thread.Source, SessionJsonOptions.Default),
            JsonSerializer.Serialize(summary.Source, SessionJsonOptions.Default));
    }

    [Fact]
    public async Task SaveThread_WhenSourceChanges_AppendsNewCanonicalBaseline()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        thread.Source = ThreadSource.SpawnedFromThread("thread_parent");

        await _store.SaveThreadAsync(thread);

        var records = await File.ReadAllLinesAsync(GetCanonicalPath(thread.Id, archived: false));
        Assert.Equal(2, records.Count(line => line.Contains("\"kind\":\"thread_opened\"", StringComparison.Ordinal)));
        var loaded = Assert.IsType<SessionThread>(await _store.LoadThreadAsync(thread.Id));
        Assert.Equal("thread_parent", loaded.Source.SpawnedFromThreadId);
    }

    [Fact]
    public async Task CommitDynamicToolDeclarations_AppendsBaselineWithoutSavingRunningTurnItems()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "Take notes", "Started.");
        var turn = Assert.Single(thread.Turns);
        turn.Status = TurnStatus.Running;
        turn.CompletedAt = null;
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var initialLineCount = File.ReadAllLines(path).Length;

        var pendingItem = CreateForkNotice(turn, 3);
        turn.Items.Add(pendingItem);
        await _store.CommitDynamicToolDeclarationsAsync(thread,
            [new(null, null, "SaveNote", "Save a note", JsonSerializer.SerializeToElement(new { type = "object" }), false, null)],
            CancellationToken.None);

        using var baseline = JsonDocument.Parse(Assert.Single(File.ReadLines(path).Skip(initialLineCount)));
        Assert.Equal(RolloutKinds.ThreadOpened, baseline.RootElement.GetProperty("kind").GetString());
        var loaded = Assert.IsType<SessionThread>(await _store.LoadThreadAsync(thread.Id));
        Assert.Equal("SaveNote", Assert.Single(loaded.DynamicToolDeclarations).Name);
        Assert.DoesNotContain(Assert.Single(loaded.Turns).Items, item => item.Id == pendingItem.Id);
    }

    [Fact]
    public async Task LoadThread_UnknownSourceSchema_FailsExplicitly()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var lines = await File.ReadAllLinesAsync(path);
        var header = JsonNode.Parse(lines[0])!.AsObject();
        header["threadOpened"]!["source"]!["schemaVersion"] = 99;
        lines[0] = header.ToJsonString(SessionJsonOptions.Default);
        await File.WriteAllLinesAsync(path, lines);

        await Assert.ThrowsAsync<NotSupportedException>(() => new ThreadStore(_root).LoadThreadAsync(thread.Id));
    }

    [Fact]
    public async Task Projection_WhenAttachmentUpdateFails_DoesNotAdvanceOffsetAndRepairsLater()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "request", "answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        long confirmedBefore;
        using (var connection = OpenStateConnection())
        {
            using var read = connection.CreateCommand();
            read.CommandText = "SELECT projected_rollout_offset FROM threads WHERE thread_id = $id";
            read.Parameters.AddWithValue("$id", thread.Id);
            confirmedBefore = (long)read.ExecuteScalar()!;

            using var trigger = connection.CreateCommand();
            trigger.CommandText = """
                CREATE TRIGGER fail_thread_attachment_projection
                BEFORE INSERT ON thread_attachments
                BEGIN
                    SELECT RAISE(ABORT, 'injected attachment projection failure');
                END;
                """;
            trigger.ExecuteNonQuery();
        }

        var imageDir = Path.Combine(_root, "attachments", "images");
        Directory.CreateDirectory(imageDir);
        var imagePath = Path.Combine(imageDir, "projection.png");
        await File.WriteAllBytesAsync(imagePath, [1, 2, 3]);
        var user = Assert.IsType<UserMessagePayload>(thread.Turns[0].Input!.Payload);
        thread.Turns[0].Input!.Payload = user with
        {
            MaterializedInputParts = [new SessionInputPart { Type = "localImage", Path = imagePath }]
        };
        await _store.SaveThreadAsync(thread);

        using (var connection = OpenStateConnection())
        {
            using var read = connection.CreateCommand();
            read.CommandText = "SELECT projected_rollout_offset FROM threads WHERE thread_id = $id";
            read.Parameters.AddWithValue("$id", thread.Id);
            Assert.Equal(confirmedBefore, (long)read.ExecuteScalar()!);

            using var drop = connection.CreateCommand();
            drop.CommandText = "DROP TRIGGER fail_thread_attachment_projection";
            drop.ExecuteNonQuery();
        }

        await _store.LoadIndexAsync();
        await _store.ReadThreadSnapshotAsync(thread.Id);

        using (var connection = OpenStateConnection())
        {
            using var read = connection.CreateCommand();
            read.CommandText = """
                SELECT projected_rollout_offset,
                       (SELECT COUNT(*) FROM thread_attachments WHERE thread_id = $id)
                FROM threads
                WHERE thread_id = $id
                """;
            read.Parameters.AddWithValue("$id", thread.Id);
            using var reader = read.ExecuteReader();
            Assert.True(reader.Read());
            Assert.Equal(new FileInfo(path).Length, reader.GetInt64(0));
            Assert.Equal(1, reader.GetInt64(1));
        }
    }

    [Fact]
    public async Task LoadIndex_ReadRepair_DoesNotOverwriteAuthoritativeGoal()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        var goal = NewGoal(ThreadGoalStatus.Active) with { ThreadId = thread.Id };
        await _store.UpsertThreadGoalAsync(goal);
        var path = GetCanonicalPath(thread.Id, archived: false);
        await File.AppendAllTextAsync(path, "{}" + Environment.NewLine);

        await _store.LoadIndexAsync();

        var restored = await _store.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(restored);
        Assert.Equal(goal.GoalId, restored.GoalId);
        Assert.Equal(goal.Objective, restored.Objective);
    }

    [Fact]
    public async Task DeleteThread_WhenRolloutDeleteFails_PreservesDatabaseStateAndAttachments()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "request", "answer");
        var imageDir = Path.Combine(_root, "attachments", "images");
        Directory.CreateDirectory(imageDir);
        var imagePath = Path.Combine(imageDir, "preserved.png");
        await File.WriteAllBytesAsync(imagePath, [1, 2, 3]);
        var user = Assert.IsType<UserMessagePayload>(thread.Turns[0].Input!.Payload);
        thread.Turns[0].Input!.Payload = user with
        {
            MaterializedInputParts = [new SessionInputPart { Type = "localImage", Path = imagePath }]
        };
        await _store.SaveThreadAsync(thread);
        var goal = NewGoal(ThreadGoalStatus.Active) with { ThreadId = thread.Id };
        await _store.UpsertThreadGoalAsync(goal);
        var rolloutPath = GetCanonicalPath(thread.Id, archived: false);
        var failingStore = new ThreadStore(
            _root,
            _store.StateDatabase,
            (_, _) => throw new IOException("injected rollout delete failure"));

        var error = Assert.Throws<IOException>(() => failingStore.DeleteThread(thread.Id));

        Assert.Contains("injected rollout delete failure", error.Message);
        Assert.True(File.Exists(rolloutPath));
        Assert.True(File.Exists(imagePath));
        Assert.NotNull(await _store.GetThreadGoalAsync(thread.Id));
        Assert.Contains(await _store.LoadIndexAsync(), summary => summary.Id == thread.Id);
        await failingStore.DisposeAsync();
    }

    [Fact]
    public async Task LoadThread_SkipsCorruptRolloutLines()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "reply");
        await _store.SaveThreadAsync(thread);

        await File.AppendAllLinesAsync(GetCanonicalPath(thread.Id, archived: false), ["{ not json"]);

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        Assert.Equal(thread.Id, loaded.Id);
        var turn = Assert.Single(loaded.Turns);
        var payload = Assert.IsType<UserMessagePayload>(turn.Input!.Payload);
        Assert.Equal("hello", payload.Text);
    }

    [Fact]
    public async Task LoadThread_ReadsLargeUtf8RecordsWithCrLfAndNoFinalNewline()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        var firstName = "跨块-" + new string('界', 64 * 1024);
        var finalName = "最终名称-🤖";
        var firstRecord = new ThreadRolloutRecord
        {
            Kind = RolloutKinds.ThreadNameUpdated,
            ThreadNameUpdated = new ThreadNameUpdatedPayload
            {
                ThreadId = thread.Id,
                DisplayName = firstName
            }
        };
        var finalRecord = new ThreadRolloutRecord
        {
            Kind = RolloutKinds.ThreadNameUpdated,
            ThreadNameUpdated = new ThreadNameUpdatedPayload
            {
                ThreadId = thread.Id,
                DisplayName = finalName
            }
        };
        var suffix = JsonSerializer.Serialize(firstRecord, SessionJsonOptions.Default)
            + "\r\n"
            + JsonSerializer.Serialize(finalRecord, SessionJsonOptions.Default);
        await File.AppendAllTextAsync(GetCanonicalPath(thread.Id, archived: false), suffix);

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        Assert.Equal(finalName, loaded.DisplayName);
    }

    [Fact]
    public async Task ContextUsageAnchor_RoundTripsAndFallsBackToTokenOnly()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        var anchor = new ContextUsageAnchor(
            Tokens: 1234,
            MessageCount: 2,
            PrefixFingerprint: "abc123",
            RequestFingerprint: "request-a",
            ContextUsageFingerprint: "context-a",
            BaseInstructionsTokenEstimate: 321);

        await _store.SaveContextUsageAnchorAsync(
            thread.Id,
            displayTokens: 5678,
            anchor: anchor,
            source: "provider_context");

        Assert.Equal(anchor, _store.LoadContextUsageAnchor(thread.Id));
        Assert.Equal(5678, _store.LoadContextUsageTokens(thread.Id));
        var anchoredSnapshot = _store.LoadContextUsageSnapshot(thread.Id);
        Assert.NotNull(anchoredSnapshot);
        Assert.Equal(5678, anchoredSnapshot!.Tokens);
        Assert.Equal("provider_context", anchoredSnapshot.Source);
        Assert.False(anchoredSnapshot.IsEstimate);

        await _store.SaveContextUsageTokensAsync(
            thread.Id,
            42,
            source: "compacted_estimate",
            isEstimate: true);

        Assert.Null(_store.LoadContextUsageAnchor(thread.Id));
        Assert.Equal(42, _store.LoadContextUsageTokens(thread.Id));
        var displaySnapshot = _store.LoadContextUsageSnapshot(thread.Id);
        Assert.NotNull(displaySnapshot);
        Assert.Equal(42, displaySnapshot!.Tokens);
        Assert.Equal("compacted_estimate", displaySnapshot.Source);
        Assert.True(displaySnapshot.IsEstimate);
    }

    [Fact]
    public async Task SaveThread_ArchiveAndUnarchive_MovesCanonicalJsonlBetweenDirectories()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);

        var activePath = GetCanonicalPath(thread.Id, archived: false);
        var archivedPath = GetCanonicalPath(thread.Id, archived: true);
        Assert.True(File.Exists(activePath));

        thread.Status = ThreadStatus.Archived;
        thread.LastActiveAt = thread.LastActiveAt.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        Assert.False(File.Exists(activePath));
        Assert.True(File.Exists(archivedPath));

        thread.Status = ThreadStatus.Active;
        thread.LastActiveAt = thread.LastActiveAt.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        Assert.True(File.Exists(activePath));
        Assert.False(File.Exists(archivedPath));
    }

    [Fact]
    public async Task SaveThread_WhenCompletedTurnOnlyAppendsNotice_WritesSingleItemRecord()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "remember this", "stored");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var initialLineCount = File.ReadAllLines(path).Length;

        thread.Turns[0].Items.Add(CreateForkNotice(thread.Turns[0], 3));
        await _store.SaveThreadAsync(thread);

        var lines = File.ReadAllLines(path);
        Assert.Equal(initialLineCount + 1, lines.Length);
        using var last = JsonDocument.Parse(lines[^1]);
        Assert.Equal(RolloutKinds.ItemAppended, last.RootElement.GetProperty("kind").GetString());
        Assert.Equal(
            "forked",
            last.RootElement
                .GetProperty("itemAppended")
                .GetProperty("item")
                .GetProperty("payload")
                .GetProperty("kind")
                .GetString());
    }

    [Fact]
    public async Task ThreadRolloutWrites_ForSameThread_AreSerializedAcrossThreadSaveAndCheckpointAppend()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "seed", "answer");
        await _store.SaveThreadAsync(thread);

        var noticeThread = CloneThreadSnapshotForTest(thread);
        noticeThread.Turns[0].Items.Add(CreateForkNotice(noticeThread.Turns[0], 3));

        await Task.WhenAll(
            Task.Run(() => _store.SaveThreadAsync(noticeThread)),
            Task.Run(() => _store.AppendCompactionCheckpointAsync(
                thread.Id,
                thread.Turns[0].Id,
                [new ChatMessage(ChatRole.Assistant, "compacted summary")],
                "manual",
                "partial",
                1000,
                100)));

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        Assert.NotNull(loaded);
        Assert.Contains(
            loaded.Turns.Single().Items,
            item => item.Type == ItemType.SystemNotice
                && item.AsSystemNotice?.Kind == "forked");

        var rollout = await File.ReadAllTextAsync(GetCanonicalPath(thread.Id, archived: false));
        Assert.Contains("\"kind\":\"context_compacted\"", rollout);
        Assert.Contains("\"kind\":\"item_appended\"", rollout);
    }

    [Fact]
    public async Task LoadThenSave_ReusesLoadedSnapshot_ForSubsequentDiff()
    {
        var original = CreateThread();
        original.DisplayName = "Initial";
        await _store.SaveThreadAsync(original);
        var path = GetCanonicalPath(original.Id, archived: false);
        var initialLineCount = File.ReadAllLines(path).Length;

        var secondStore = new ThreadStore(_root);
        var loaded = await secondStore.LoadThreadAsync(original.Id);
        Assert.NotNull(loaded);

        loaded.DisplayName = "Renamed after load";
        await secondStore.SaveThreadAsync(loaded);

        var roundTrip = await secondStore.LoadThreadAsync(original.Id);
        Assert.NotNull(roundTrip);
        Assert.Equal("Renamed after load", roundTrip.DisplayName);
        Assert.Equal(initialLineCount + 1, File.ReadAllLines(path).Length);
    }

    [Fact]
    public async Task DeleteThread_ClearsCachedSnapshot_BeforeRecreatingSameId()
    {
        var thread = CreateThread();
        thread.DisplayName = "Before delete";
        await _store.SaveThreadAsync(thread);

        _store.DeleteThread(thread.Id);

        var recreated = CreateThread(thread.Id);
        recreated.DisplayName = "After recreate";
        recreated.LastActiveAt = recreated.LastActiveAt.AddMinutes(1);
        await _store.SaveThreadAsync(recreated);
        var path = GetCanonicalPath(thread.Id, archived: false);

        var loaded = await _store.LoadThreadAsync(thread.Id);
        Assert.NotNull(loaded);
        Assert.Equal("After recreate", loaded.DisplayName);
        Assert.Equal(3, File.ReadAllLines(path).Length);
    }

    [Fact]
    public async Task ContextUsageTokens_SaveUpdateAndDeleteWithThread()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);

        Assert.Null(_store.LoadContextUsageTokens(thread.Id));

        await _store.SaveContextUsageTokensAsync(thread.Id, 42_000);
        Assert.Equal(42_000, _store.LoadContextUsageTokens(thread.Id));

        await _store.SaveContextUsageTokensAsync(thread.Id, 17_500);
        Assert.Equal(17_500, _store.LoadContextUsageTokens(thread.Id));

        _store.DeleteThread(thread.Id);
        Assert.Null(_store.LoadContextUsageTokens(thread.Id));
    }

    [Fact]
    public async Task SaveThread_MultipleSavesWithMutableObject_RoundTripsFinalState()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);

        var turn = new SessionTurn
        {
            Id = "turn_001",
            ThreadId = thread.Id,
            Status = TurnStatus.Running,
            StartedAt = thread.CreatedAt.AddSeconds(1)
        };
        var userItem = new SessionItem
        {
            Id = "item_001",
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt,
            CompletedAt = turn.StartedAt,
            Payload = new UserMessagePayload { Text = "hello" }
        };
        turn.Input = userItem;
        turn.Items.Add(userItem);
        thread.Turns.Add(turn);
        thread.LastActiveAt = turn.StartedAt;
        await _store.SaveThreadAsync(thread);

        var toolCall = new SessionItem
        {
            Id = "item_002",
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Started,
            CreatedAt = turn.StartedAt.AddSeconds(1),
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call_001"
            }
        };
        turn.Items.Add(toolCall);
        turn.TokenUsage = new TokenUsageInfo { InputTokens = 10, OutputTokens = 1 };
        await _store.SaveThreadAsync(thread);

        toolCall.Status = ItemStatus.Completed;
        toolCall.CompletedAt = turn.StartedAt.AddSeconds(2);
        turn.Items.Add(new SessionItem
        {
            Id = "item_003",
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = turn.StartedAt.AddSeconds(2),
            CompletedAt = turn.StartedAt.AddSeconds(2),
            Payload = new ToolResultPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call_001",
                Result = "world",
                Success = true
            }
        });
        turn.TokenUsage = new TokenUsageInfo { InputTokens = 20, OutputTokens = 2 };
        await _store.SaveThreadAsync(thread);

        turn.Status = TurnStatus.Completed;
        turn.CompletedAt = turn.StartedAt.AddSeconds(3);
        thread.LastActiveAt = turn.CompletedAt.Value;
        await _store.SaveThreadAsync(thread);

        var rolloutPath = GetCanonicalPath(thread.Id, archived: false);
        var records = File.ReadAllLines(rolloutPath)
            .Select(line => JsonDocument.Parse(line))
            .ToList();
        try
        {
            Assert.Single(records, record =>
                record.RootElement.GetProperty("kind").GetString() == RolloutKinds.TurnStarted
                && record.RootElement.GetProperty("turnStarted").GetProperty("turn").GetProperty("id").GetString() == turn.Id);
            Assert.Single(records, record =>
                record.RootElement.GetProperty("kind").GetString() == RolloutKinds.TurnCompleted
                && record.RootElement.GetProperty("turnCompleted").GetProperty("turnId").GetString() == turn.Id);
            Assert.Equal(4, records.Count(record =>
                record.RootElement.GetProperty("kind").GetString() == RolloutKinds.ItemAppended
                && record.RootElement.GetProperty("itemAppended").GetProperty("turnId").GetString() == turn.Id));
        }
        finally
        {
            foreach (var record in records)
                record.Dispose();
        }

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        Assert.NotNull(loaded);
        var loadedTurn = Assert.Single(loaded.Turns);
        Assert.Equal(TurnStatus.Completed, loadedTurn.Status);
        Assert.Equal(3, loadedTurn.Items.Count);
        Assert.Equal("hello", loadedTurn.Input?.AsUserMessage?.Text);
        Assert.Equal(ItemStatus.Completed, loadedTurn.Items[1].Status);
        Assert.Equal("world", loadedTurn.Items[2].AsToolResult?.Result);
        Assert.Equal(20, loadedTurn.TokenUsage?.InputTokens);
    }

    [Fact]
    public async Task RollbackThreadAsync_AppendsRollbackRecord_AndColdReloadRemovesTailTurns()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "first", "one");
        AddTurnWithMessages(thread, "second", "two");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var initialLineCount = File.ReadAllLines(path).Length;

        thread.Turns.RemoveAt(thread.Turns.Count - 1);
        thread.LastActiveAt = DateTimeOffset.UtcNow.AddMinutes(1);
        await _store.RollbackThreadAsync(thread, 1);

        var lines = File.ReadAllLines(path);
        Assert.Equal(initialLineCount + 1, lines.Length);
        Assert.Contains(RolloutKinds.ThreadRolledBack, lines[^1]);

        var secondStore = new ThreadStore(_root);
        var loaded = await secondStore.LoadThreadAsync(thread.Id);
        Assert.NotNull(loaded);
        var remaining = Assert.Single(loaded.Turns);
        Assert.Equal("first", remaining.Input?.AsUserMessage?.Text);
        Assert.Equal("one", remaining.Items[1].AsAgentMessage?.Text);
        Assert.Equal(2, loaded.TurnSequenceHighWatermark);
        Assert.Equal(3, SessionIdGenerator.ReserveNextTurnSequence(loaded));
    }

    [Fact]
    public async Task QueuedInputs_ArePersistedAppendOnly_AndColdReloadPreservesFifo()
    {
        var thread = CreateThread();
        var first = CreateQueuedInput(thread.Id, "first");
        var second = CreateQueuedInput(thread.Id, "second");
        thread.QueuedInputs.Add(first);
        thread.QueuedInputs.Add(second);
        await _store.SaveThreadAsync(thread);

        var secondStore = new ThreadStore(_root);
        var loaded = await secondStore.LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        Assert.Equal(["first", "second"], loaded.QueuedInputs.Select(q => q.DisplayText).ToArray());

        thread.QueuedInputs.RemoveAt(0);
        thread.LastActiveAt = DateTimeOffset.UtcNow.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        var thirdStore = new ThreadStore(_root);
        var reloaded = await thirdStore.LoadThreadAsync(thread.Id);

        Assert.NotNull(reloaded);
        var remaining = Assert.Single(reloaded.QueuedInputs);
        Assert.Equal(second.Id, remaining.Id);
        Assert.Equal("second", remaining.DisplayText);
    }

    [Fact]
    public async Task QueuedInputStatusAndTriggerMetadata_ArePersisted()
    {
        var thread = CreateThread();
        var queued = CreateQueuedInput(thread.Id, "guide me") with
        {
            TriggerKind = "workflow",
            TriggerLabel = "Workflow run",
            TriggerRefId = "run-7"
        };
        thread.QueuedInputs.Add(queued);
        await _store.SaveThreadAsync(thread);

        thread.QueuedInputs[0] = queued with
        {
            Status = "guidancePending",
            ReadyAfterTurnId = "turn_active"
        };
        thread.LastActiveAt = DateTimeOffset.UtcNow.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        var reloaded = Assert.Single(loaded.QueuedInputs);
        Assert.Equal("guidancePending", reloaded.Status);
        Assert.Equal("turn_active", reloaded.ReadyAfterTurnId);
        Assert.Equal("workflow", reloaded.TriggerKind);
        Assert.Equal("Workflow run", reloaded.TriggerLabel);
        Assert.Equal("run-7", reloaded.TriggerRefId);
    }

    [Fact]
    public async Task QueuedInputReorder_IsPersistedAppendOnly()
    {
        var thread = CreateThread();
        var first = CreateQueuedInput(thread.Id, "first");
        var second = CreateQueuedInput(thread.Id, "second");
        var third = CreateQueuedInput(thread.Id, "third");
        thread.QueuedInputs.AddRange([first, second, third]);
        await _store.SaveThreadAsync(thread);

        thread.QueuedInputs = [third, first, second];
        thread.LastActiveAt = DateTimeOffset.UtcNow.AddMinutes(1);
        await _store.SaveThreadAsync(thread);

        var lines = await File.ReadAllLinesAsync(GetCanonicalPath(thread.Id, archived: false));
        Assert.Contains(lines, line => line.Contains(RolloutKinds.QueuedInputReordered, StringComparison.Ordinal));

        var secondStore = new ThreadStore(_root);
        var loaded = await secondStore.LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        Assert.Equal(["third", "first", "second"], loaded.QueuedInputs.Select(q => q.DisplayText).ToArray());
    }

    [Fact]
    public async Task GuidanceUserItem_DoesNotReplaceOriginalTurnInputOnColdReload()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "initial", "partial", TurnStatus.Running);
        await _store.SaveThreadAsync(thread);
        var turn = thread.Turns[0];

        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call_guidance_order",
                Arguments = new JsonObject()
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call_guidance_order",
                Result = "tool result",
                Success = true
            }
        });

        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(5),
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new UserMessagePayload
            {
                Text = "guidance",
                DeliveryMode = "guidance"
            }
        });
        await _store.SaveThreadAsync(thread);

        var secondStore = new ThreadStore(_root);
        var loaded = await secondStore.LoadThreadAsync(thread.Id);

        Assert.NotNull(loaded);
        var loadedTurn = Assert.Single(loaded.Turns);
        Assert.Equal("initial", loadedTurn.Input?.AsUserMessage?.Text);
        Assert.Equal(
            [ItemType.UserMessage, ItemType.AgentMessage, ItemType.ToolCall, ItemType.ToolResult, ItemType.UserMessage],
            loadedTurn.Items.Select(i => i.Type).ToArray());
        var guidance = Assert.IsType<UserMessagePayload>(loadedTurn.Items[^1].Payload);
        Assert.Equal("guidance", guidance.Text);
        Assert.Equal("guidance", guidance.DeliveryMode);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_IncludesPairedToolCallAndResult()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "before tool", TurnStatus.Failed);
        var turn = thread.Turns[0];
        turn.Error = "boom";

        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call-1",
                Arguments = new JsonObject { ["path"] = "a.txt" }
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-1",
                Result = "tool result",
                Success = true
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(5),
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new AgentMessagePayload { Text = "partial answer" }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            [
                "user:hello",
                "assistant:before toolfunction_call:ReadFile:call-1",
                "tool:function_result:call-1:tool result",
                "assistant:partial answer"
            ],
            FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_RestoresToolImageAsStructuredContent()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "inspect", "before tool", TurnStatus.Completed);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "Screenshot",
                ProviderFlatName = "Screenshot",
                CallId = "call-image",
                Arguments = new JsonObject()
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-image",
                Result = "fallback",
                Success = true,
                ContentItems =
                [
                    new PluginFunctionContentItem { Type = "text", Text = "captured" },
                    new PluginFunctionContentItem
                    {
                        Type = "image",
                        MediaType = "image/png",
                        DataBase64 = Convert.ToBase64String(new byte[] { 1, 2, 3 })
                    }
                ]
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.True(session.TryGetInMemoryChatHistory(
            out var history,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var functionResult = Assert.Single(
            history.SelectMany(message => message.Contents).OfType<FunctionResultContent>());
        var modelContents = functionResult.Result switch
        {
            IList<AIContent> contents => contents.ToList(),
            JsonElement json => json.Deserialize<List<AIContent>>(SessionPersistenceJsonOptions.Default),
            _ => null
        };
        Assert.NotNull(modelContents);
        Assert.IsType<TextContent>(modelContents![0]);
        Assert.IsType<DataContent>(modelContents[1]);
        Assert.DoesNotContain(modelContents, content => content is TextContent text
            && text.Text.Contains("data:image/", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_ReplaysImageGenerationItemAsImagegenToolCall()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "before image", TurnStatus.Completed);
        var turn = thread.Turns[0];
        var imageBytes = "png-bytes"u8.ToArray();
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ImageGeneration,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ImageGenerationPayload
            {
                CallId = "ig_new",
                Status = "completed",
                RevisedPrompt = "A blue square",
                Result = Convert.ToBase64String(imageBytes),
                MediaType = "image/png",
                SavedPath = "/workspace/.craft/generated_images/thread/ig_new.png",
                SaveStatus = "saved"
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var contents = chatHistory.SelectMany(message => message.Contents).ToList();
        var call = contents.OfType<FunctionCallContent>().Single(content => content.CallId == "ig_new");
        Assert.Equal("imagegen", call.Name);
        Assert.Equal("image_gen", call.AdditionalProperties!["namespace"]);
        Assert.Equal("A blue square", call.Arguments!["prompt"]?.ToString());
        var result = contents.OfType<FunctionResultContent>().Single(content => content.CallId == "ig_new");
        var output = Assert.IsAssignableFrom<IEnumerable<AIContent>>(result.Result).ToList();
        Assert.Equal(imageBytes, Assert.IsType<DataContent>(output[0]).Data.ToArray());
        Assert.Contains(
            "/workspace/.craft/generated_images/thread/ig_new.png",
            Assert.IsType<TextContent>(output[1]).Text,
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_ReplaysWebSearchItemAsWebRunCallWithOriginalArgumentsAndOutput()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "searched", TurnStatus.Completed);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.WebSearch,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new WebSearchPayload
            {
                CallId = "ws_1",
                Status = "completed",
                Query = "dotnet",
                Action = new JsonObject { ["type"] = "search", ["query"] = "dotnet", ["queries"] = null },
                Results = [new JsonObject { ["ref_id"] = "turn0search0" }],
                Arguments = new JsonObject { ["search_query"] = new JsonArray(new JsonObject { ["q"] = "dotnet" }) },
                Output = "Result citeturn0search0"
            }
        });
        await _store.SaveThreadAsync(thread);

        var loaded = await _store.LoadThreadAsync(thread.Id);
        var persisted = Assert.IsType<WebSearchPayload>(
            loaded!.Turns[0].Items.Single(item => item.Type == ItemType.WebSearch).Payload);
        Assert.Equal("Result citeturn0search0", persisted.Output);
        Assert.Equal("dotnet", persisted.Arguments!["search_query"]![0]!["q"]!.GetValue<string>());

        var session = await _store.LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var contents = chatHistory.SelectMany(message => message.Contents).ToList();
        var call = contents.OfType<FunctionCallContent>().Single(content => content.CallId == "ws_1");
        Assert.Equal("run", call.Name);
        Assert.Equal("web", call.AdditionalProperties!["namespace"]);
        Assert.Equal("""[{"q":"dotnet"}]""", JsonSerializer.Serialize(call.Arguments!["search_query"]));
        var result = contents.OfType<FunctionResultContent>().Single(content => content.CallId == "ws_1");
        Assert.Equal("Result citeturn0search0", result.Result?.ToString());
    }

    [Fact]
    public async Task PendingSubAgentMailbox_IsOrderedByCreatedAtThenId()
    {
        var root = CreateThread();
        await _store.SaveThreadAsync(root);
        var createdAt = DateTimeOffset.UtcNow;
        foreach (var entry in new[]
        {
            new SubAgentMailboxEntry
            {
                Id = "mail-z",
                RootThreadId = root.Id,
                TargetAgentPath = "/root/worker",
                Message = "third",
                CreatedAt = createdAt
            },
            new SubAgentMailboxEntry
            {
                Id = "mail-b",
                RootThreadId = root.Id,
                TargetAgentPath = "/root/worker",
                Message = "first",
                CreatedAt = createdAt.AddSeconds(-1)
            },
            new SubAgentMailboxEntry
            {
                Id = "mail-a",
                RootThreadId = root.Id,
                TargetAgentPath = "/root/worker",
                Message = "second",
                CreatedAt = createdAt
            }
        })
        {
            await _store.AddSubAgentMailboxEntryAsync(entry);
        }

        var pending = await _store.ListPendingSubAgentMailboxAsync(root.Id, "/root/worker");

        Assert.Equal(["mail-b", "mail-a", "mail-z"], pending.Select(entry => entry.Id));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_SubAgentMailboxUserItem_ReplaysAsUserMessage()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "before mailbox", TurnStatus.Completed);
        var turn = thread.Turns[0];
        const string notification = """
            Task name: /root
            Sender: /root/inspect
            Payload:
            The review is done.
            """;
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new UserMessagePayload
            {
                Text = "SubAgent message from /root/inspect",
                DeliveryMode = SubAgentMailboxDelivery.DeliveryMode,
                MaterializedInputParts = [new SessionInputPart { Type = "text", Text = notification }]
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            [
                "user:hello",
                "assistant:before mailbox",
                $"user:{notification}"
            ],
            FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_EmptyToolArgumentsBecomeEmptyDictionary()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "before tool", TurnStatus.Failed);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "GetStatus",
                ProviderFlatName = "GetStatus",
                CallId = "call-1",
                Arguments = new JsonObject()
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-1",
                Result = "ok",
                Success = true
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var call = chatHistory
            .SelectMany(message => message.Contents)
            .OfType<FunctionCallContent>()
            .Single();
        var arguments = Assert.IsAssignableFrom<IDictionary<string, object?>>(call.Arguments);
        Assert.Empty(arguments);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_MergesReasoningTextAndToolCallIntoOneAssistantMessage()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "I will inspect.");
        var turn = thread.Turns[0];
        turn.Items.Insert(1, new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ReasoningContent,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ReasoningContentPayload { Text = "need file" }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call-1",
                Arguments = new JsonObject { ["path"] = "a.txt" }
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(5),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-1",
                Result = "contents",
                Success = true
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            [
                "user:hello",
                "assistant:reasoning:need fileI will inspect.function_call:ReadFile:call-1",
                "tool:function_result:call-1:contents"
            ],
            FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_MergesMultipleToolCallsAndKeepsToolResultsPaired()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "Checking tools.");
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "call-1",
                Arguments = new JsonObject { ["path"] = "a.txt" }
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ListFiles",
                ProviderFlatName = "ListFiles",
                CallId = "call-2",
                Arguments = new JsonObject()
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(5),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-2",
                Result = "files",
                Success = true
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(6),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = "call-1",
                Result = "contents",
                Success = true
            }
        });
        await _store.SaveThreadAsync(thread);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            [
                "user:hello",
                "assistant:Checking tools.function_call:ReadFile:call-1function_call:ListFiles:call-2",
                "tool:function_result:call-2:files",
                "tool:function_result:call-1:contents"
            ],
            FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_SkipsDanglingToolPairs()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "before", TurnStatus.Failed);
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolCallPayload
            {
                ToolName = "ReadFile",
                ProviderFlatName = "ReadFile",
                CallId = "missing",
                Arguments = new JsonObject()
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new ToolResultPayload
            {
                CallId = string.Empty,
                Result = "ignored",
                Success = true
            }
        });
        await _store.SaveThreadAsync(thread);

        var agent = CreateAgent();
        var session = await _store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(["user:hello", "assistant:before"], FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_RebuildsMcpLifecycleItemWithoutLeakingClientData()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "calling MCP");
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.McpToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new McpToolCallPayload
            {
                Namespace = "mcp__review",
                ToolName = "lookup",
                ProviderFlatName = "mcp__review__lookup",
                ToolDefinitionId = "Mcp:review:lookup_raw",
                RuntimeBindingId = "mcp:review:lookup_raw:7",
                BindingRevision = 7,
                SnapshotRevision = 11,
                McpGeneration = 7,
                Source = new ToolSourceProvenancePayload
                {
                    Kind = "Mcp",
                    SourceId = "review",
                    SourceToolId = "lookup_raw",
                    Origin = "workspace"
                },
                Presentation = new ToolPresentationPayload
                {
                    PresentationId = "core.review",
                    Options = new JsonObject { ["variant"] = "compact" }
                },
                Server = "review",
                SourceToolId = "lookup_raw",
                CallId = "mcp-call-1",
                Status = "completed",
                Success = true,
                McpAppResourceUri = "ui://review/lookup",
                Arguments = new JsonObject { ["id"] = 7 },
                ModelContentItems = [new PluginFunctionContentItem { Type = "text", Text = "safe result" }],
                StructuredContent = new JsonObject { ["secret"] = "client-only" },
                Meta = new JsonObject { ["token"] = "host-only" }
            }
        });
        await _store.SaveThreadAsync(thread);

        var persisted = await _store.LoadThreadAsync(thread.Id);
        var persistedPayload = Assert.IsType<McpToolCallPayload>(
            Assert.Single(
                Assert.Single(persisted!.Turns).Items,
                item => item.Type == ItemType.McpToolCall).Payload);
        Assert.Equal("Mcp:review:lookup_raw", persistedPayload.ToolDefinitionId);
        Assert.Equal("mcp:review:lookup_raw:7", persistedPayload.RuntimeBindingId);
        Assert.Equal(7, persistedPayload.BindingRevision);
        Assert.Equal(11, persistedPayload.SnapshotRevision);
        Assert.Equal(7, persistedPayload.McpGeneration);
        Assert.Equal("ui://review/lookup", persistedPayload.McpAppResourceUri);
        Assert.Equal("workspace", persistedPayload.Source!.Origin);
        Assert.Equal("core.review", persistedPayload.Presentation!.PresentationId);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);
        var formatted = FormatHistoryWithContents(session);

        Assert.Contains("assistant:calling MCPfunction_call:lookup:mcp-call-1", formatted);
        Assert.Contains("tool:function_result:mcp-call-1:safe result", formatted);
        Assert.DoesNotContain(formatted, value => value.Contains("client-only", StringComparison.Ordinal));
        Assert.DoesNotContain(formatted, value => value.Contains("host-only", StringComparison.Ordinal));

        Assert.True(session.TryGetInMemoryChatHistory(
            out var history,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var call = Assert.Single(history.SelectMany(message => message.Contents).OfType<FunctionCallContent>());
        Assert.Equal("mcp__review", call.AdditionalProperties!["openai.responses.function_call.namespace"]);
        Assert.Equal("mcp__review__lookup", call.AdditionalProperties["dotcraft.tool.provider_flat_name"]);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_SkipsInProgressDynamicLifecycleItem()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "calling dynamic tool");
        var turn = thread.Turns[0];
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.DynamicToolCall,
            Status = ItemStatus.Streaming,
            CreatedAt = DateTimeOffset.UtcNow,
            Payload = new DynamicToolCallPayload
            {
                Namespace = "board",
                ToolName = "lookup",
                ProviderFlatName = "board__lookup",
                CallId = "dynamic-call-1",
                Status = "inProgress",
                Arguments = new JsonObject { ["id"] = 7 }
            }
        });
        await _store.SaveThreadAsync(thread);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["user:hello", "assistant:calling dynamic tool"],
            FormatHistoryWithContents(session));
    }

    [Fact]
    public async Task LoadSession_RestoresDynamicToolAudioContentItemsInModelVisibleHistory()
    {
        var thread = CreateThread();
        var turn = new SessionTurn
        {
            Id = SessionIdGenerator.NewTurnId(1),
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow
        };
        thread.Turns.Add(turn);
        var audioBytes = new byte[] { 9, 8, 7, 6 };
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(1),
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            Payload = new UserMessagePayload { Text = "play clip" }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(2),
            TurnId = turn.Id,
            Type = ItemType.DynamicToolCall,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new DynamicToolCallPayload
            {
                Namespace = "media",
                ToolName = "FetchClip",
                ProviderFlatName = "media__FetchClip",
                CallId = "dynamic-audio-1",
                Status = "completed",
                Success = true,
                Arguments = new JsonObject { ["id"] = "clip-1" },
                ContentItems =
                [
                    new PluginFunctionContentItem { Type = "text", Text = "Clip loaded." },
                    new PluginFunctionContentItem
                    {
                        Type = "audio",
                        MediaType = "audio/wav",
                        DataBase64 = Convert.ToBase64String(audioBytes)
                    },
                    new PluginFunctionContentItem
                    {
                        Type = "audio",
                        MediaType = "audio/mpeg",
                        Url = "https://example.com/clip.mp3"
                    }
                ]
            }
        });
        await _store.SaveThreadAsync(thread);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);
        Assert.True(session.TryGetInMemoryChatHistory(
            out var history,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));
        var result = Assert.Single(
            history.SelectMany(message => message.Contents).OfType<FunctionResultContent>());
        var restored = Assert.IsAssignableFrom<IReadOnlyList<AIContent>>(result.Result);
        Assert.Equal(3, restored.Count);
        Assert.Equal("Clip loaded.", Assert.IsType<TextContent>(restored[0]).Text);
        var data = Assert.IsType<DataContent>(restored[1]);
        Assert.Equal("audio/wav", data.MediaType);
        Assert.Equal(audioBytes, data.Data.ToArray());
        var uri = Assert.IsType<UriContent>(restored[2]);
        Assert.Equal("audio/mpeg", uri.MediaType);
        Assert.Equal(new Uri("https://example.com/clip.mp3"), uri.Uri);
    }

    [Fact]
    public async Task LoadIndex_ListsSavedThreadsWithMetadataAndExcludesDeleted()
    {
        Assert.Empty(await _store.LoadIndexAsync());
        var deleted = CreateThread();
        var kept = CreateThread();
        kept.Metadata[ThreadVisibility.InternalMetadataKey] = "background-helper";
        await _store.SaveThreadAsync(deleted);
        await _store.SaveThreadAsync(kept);
        Assert.Equal(2, (await _store.LoadIndexAsync()).Count);

        _store.DeleteThread(deleted.Id);

        var summary = Assert.Single(await _store.LoadIndexAsync());
        Assert.Equal(kept.Id, summary.Id);
        Assert.True(ThreadVisibility.IsInternal(summary));
        Assert.Equal("background-helper", summary.Metadata[ThreadVisibility.InternalMetadataKey]);
    }

    [Fact]
    public async Task LoadIndex_WhenRolloutFileIsMissing_ExcludesStaleMetadataRow()
    {
        var stale = CreateThread();
        var current = CreateThread();
        await _store.SaveThreadAsync(stale);
        await _store.SaveThreadAsync(current);
        File.Delete(GetCanonicalPath(stale.Id, archived: false));

        var index = await new ThreadStore(_root).LoadIndexAsync();

        Assert.DoesNotContain(index, s => s.Id == stale.Id);
        Assert.Contains(index, s => s.Id == current.Id);
    }

    [Fact]
    public async Task LoadIndex_WhenProjectionRowIsMissing_RepairsFromRolloutImmediately()
    {
        var thread = CreateThread();
        thread.DisplayName = "Recovered thread";
        AddTurnWithMessages(thread, "first request", "answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);

        using (var connection = OpenStateConnection())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "DELETE FROM threads WHERE thread_id = $thread_id";
            command.Parameters.AddWithValue("$thread_id", thread.Id);
            command.ExecuteNonQuery();
        }

        var summary = Assert.Single(await _store.LoadIndexAsync());
        Assert.Equal(thread.Id, summary.Id);
        Assert.Equal("Recovered thread", summary.DisplayName);
        Assert.Equal(1, summary.TurnCount);

        using var repairedConnection = OpenStateConnection();
        using var repairedCommand = repairedConnection.CreateCommand();
        repairedCommand.CommandText = "SELECT projected_rollout_offset FROM threads WHERE thread_id = $thread_id";
        repairedCommand.Parameters.AddWithValue("$thread_id", thread.Id);
        Assert.Equal(new FileInfo(path).Length, (long)repairedCommand.ExecuteScalar()!);
    }

    [Fact]
    public async Task LoadIndex_WhenProjectionOffsetIsStale_RebuildsLatestMetadata()
    {
        var thread = CreateThread();
        thread.DisplayName = "Latest name";
        AddTurnWithMessages(thread, "first request", "answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);

        using (var connection = OpenStateConnection())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = """
                UPDATE threads
                SET display_name = 'stale name', turn_count = 0, projected_rollout_offset = 0
                WHERE thread_id = $thread_id
                """;
            command.Parameters.AddWithValue("$thread_id", thread.Id);
            command.ExecuteNonQuery();
        }

        var summary = Assert.Single(await _store.LoadIndexAsync());
        Assert.Equal("Latest name", summary.DisplayName);
        Assert.Equal(1, summary.TurnCount);

        using var repairedConnection = OpenStateConnection();
        using var repairedCommand = repairedConnection.CreateCommand();
        repairedCommand.CommandText = "SELECT projected_rollout_offset FROM threads WHERE thread_id = $thread_id";
        repairedCommand.Parameters.AddWithValue("$thread_id", thread.Id);
        Assert.Equal(new FileInfo(path).Length, (long)repairedCommand.ExecuteScalar()!);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenSessionRowMissing_RebuildsChatHistoryFromRollout()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "hello", "world");
        await _store.SaveThreadAsync(thread);

        var store = new ThreadStore(_root);
        var agent = CreateAgent();

        var session = await store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            ["user:hello", "assistant:world"],
            await ExtractHistoryAsync(agent, session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenOnlyCancelledTurnExists_ReplaysCompletedTextItems()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "Partial request", "Partial answer", TurnStatus.Cancelled);
        await _store.SaveThreadAsync(thread);

        var store = new ThreadStore(_root);
        var agent = CreateAgent();

        var session = await store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            ["user:Partial request", "assistant:Partial answer"],
            await ExtractHistoryAsync(agent, session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_PrefersMaterializedInputParts_WhenRebuildingHistory()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "display only", "assistant reply");
        var userPayload = Assert.IsType<UserMessagePayload>(thread.Turns[0].Input?.Payload);
        thread.Turns[0].Input!.Payload = userPayload with
        {
            NativeInputParts = [new SessionInputPart { Type = "text", Text = "native text" }],
            MaterializedInputParts = [new SessionInputPart { Type = "text", Text = "materialized text" }]
        };
        await _store.SaveThreadAsync(thread);

        var store = new ThreadStore(_root);
        var agent = CreateAgent();

        var session = await store.LoadOrCreateSessionAsync(agent, thread.Id);

        Assert.Equal(
            ["user:materialized text", "assistant:assistant reply"],
            await ExtractHistoryAsync(agent, session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenCheckpointExists_RebuildsFromCheckpointAndTail()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "old seed", "old answer");
        AddTurnWithMessages(thread, "recent request", "recent answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[0].Id,
            [new ChatMessage(ChatRole.Assistant, "compacted summary")],
            "manual",
            "partial",
            1000,
            100);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["assistant:compacted summary", "user:recent request", "assistant:recent answer"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task ReplayModelHistory_WithLargeCoveredPrefix_ReadsOnlyCheckpointTail()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "old request", new string('x', 512 * 1024));
        AddTurnWithMessages(thread, "recent request", "recent projected answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[0].Id,
            [new ChatMessage(ChatRole.Assistant, "compacted summary")],
            "manual",
            "partial",
            1000,
            100);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "recent exact request"), new ChatMessage(ChatRole.Assistant, "recent exact answer")],
            thread.Turns[1].Id);

        var replay = await new ThreadRolloutStore(_root).ReplayModelHistoryAsync(thread.Id, thread);
        var pathLength = new FileInfo(GetCanonicalPath(thread.Id, archived: false)).Length;

        Assert.Equal(
            ["compacted summary", "recent exact request", "recent exact answer"],
            replay.Messages.Select(static message => message.Text));
        Assert.True(replay.BytesRead < pathLength / 2, $"Expected bounded tail scan, read {replay.BytesRead} of {pathLength} bytes.");
        Assert.InRange(replay.RecordsDecoded, 2, 3);
    }

    [Fact]
    public async Task LoadLatestProviderHistoryInputs_WithLargeSupersededPrefix_TruncatesAtLatestValidReplacement()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "old turn", new string('p', 512 * 1024));
        AddTurnWithMessages(thread, "new turn", "tail answer");
        await _store.SaveThreadAsync(thread);

        await _store.ReplaceProviderHistoryAsync(new ProviderHistoryReplacedPayload
        {
            SchemaVersion = ProviderHistorySchema.CurrentSchemaVersion,
            ThreadId = thread.Id,
            Protocol = ProviderHistorySchema.OpenAIResponsesProtocol,
            GenerationId = "gen-old",
            ContextWindowId = "win-old",
            CoveredThroughTurnId = thread.Turns[0].Id,
            Reason = ProviderHistoryReasons.RemoteCompaction,
            Entries = [new ProviderHistoryEntry
            {
                EntryId = "old-compaction",
                Item = JsonSerializer.SerializeToElement(new { type = "compaction", encrypted_content = new string('a', 64 * 1024) })
            }]
        });
        await _store.ReplaceProviderHistoryAsync(new ProviderHistoryReplacedPayload
        {
            SchemaVersion = ProviderHistorySchema.CurrentSchemaVersion,
            ThreadId = thread.Id,
            Protocol = ProviderHistorySchema.OpenAIResponsesProtocol,
            GenerationId = "gen-new",
            ContextWindowId = "win-new",
            CoveredThroughTurnId = thread.Turns[1].Id,
            Reason = ProviderHistoryReasons.RemoteCompaction,
            Entries = [new ProviderHistoryEntry
            {
                EntryId = "new-compaction",
                Item = JsonSerializer.SerializeToElement(new { type = "compaction", encrypted_content = "latest" })
            }]
        });

        var rolloutStore = new ThreadRolloutStore(_root);
        var surviving = thread.Turns.Select(static t => t.Id).ToHashSet(StringComparer.Ordinal);
        var (records, checkpointAt, truncated) = await rolloutStore.LoadLatestProviderHistoryInputsAsync(thread.Id, surviving);

        Assert.True(truncated);
        Assert.Null(checkpointAt);
        var only = Assert.Single(records);
        Assert.Equal("gen-new", only.ProviderHistoryReplaced?.GenerationId);
    }

    [Fact]
    public async Task ReplayModelHistory_UnsupportedSchemaVersionFallsBackWholeTurnAndPreservesOtherExactTurns()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected first request", "projected first answer");
        AddTurnWithMessages(thread, "projected second request", "projected second answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "exact first request"), new ChatMessage(ChatRole.Assistant, "exact first answer")],
            thread.Turns[0].Id);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "exact second request"), new ChatMessage(ChatRole.Assistant, "exact second answer")],
            thread.Turns[1].Id);

        var invalidBatch = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            modelHistoryMessagesAppended = new
            {
                threadId = thread.Id,
                turnId = thread.Turns[0].Id,
                messages = new[]
                {
                    new { schemaVersion = 2, turnId = thread.Turns[0].Id, role = "assistant", contents = Array.Empty<object>() }
                }
            }
        };
        var path = GetCanonicalPath(thread.Id, archived: false);
        await File.AppendAllTextAsync(path, JsonSerializer.Serialize(invalidBatch, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(
            ["projected first request", "projected first answer", "exact second request", "exact second answer"],
            replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(thread.Turns[0].Id, Assert.IsAssignableFrom<IReadOnlySet<string>>(replay.FallbackTurnIds));
        Assert.DoesNotContain(thread.Turns[1].Id, replay.FallbackTurnIds!);
        Assert.Contains(replay.Warnings!, warning =>
            warning.Code == "invalid_model_batch" && warning.TurnId == thread.Turns[0].Id);
    }

    [Fact]
    public async Task ReplayModelHistory_ConflictingToolIdentityFallsBackWholeTurn()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected first request", "projected first answer");
        AddTurnWithMessages(thread, "projected second request", "projected second answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "exact first request")],
            thread.Turns[0].Id);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "exact second request")],
            thread.Turns[1].Id);

        var conflictingBatch = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            modelHistoryMessagesAppended = new
            {
                threadId = thread.Id,
                turnId = thread.Turns[0].Id,
                messages = new[]
                {
                    new
                    {
                        schemaVersion = 1,
                        turnId = thread.Turns[0].Id,
                        role = "assistant",
                        contents = new[]
                        {
                            new
                            {
                                kind = "function_call",
                                payload = new
                                {
                                    callId = "call_conflict",
                                    name = "read_file",
                                    arguments = new { path = "sample.txt" },
                                    informationalOnly = false,
                                    @namespace = "tools",
                                    providerFlatName = (string?)null,
                                    additionalProperties = new Dictionary<string, object?>
                                    {
                                        ["openai.responses.function_call.namespace"] = "different"
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };
        var path = GetCanonicalPath(thread.Id, archived: false);
        await File.AppendAllTextAsync(
            path,
            JsonSerializer.Serialize(conflictingBatch, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(
            ["projected first request", "projected first answer", "exact second request"],
            replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(thread.Turns[0].Id, Assert.IsAssignableFrom<IReadOnlySet<string>>(replay.FallbackTurnIds));
        Assert.Contains(replay.Warnings!, warning =>
            warning.Code == "invalid_model_batch" && warning.TurnId == thread.Turns[0].Id);
    }

    [Fact]
    public async Task ReplayModelHistory_CrossThreadBatchFallsBackToCanonicalTurn()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected request", "projected answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var foreignBatch = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            modelHistoryMessagesAppended = new
            {
                threadId = "different-thread",
                turnId = thread.Turns[0].Id,
                messages = new[]
                {
                    new
                    {
                        schemaVersion = 1,
                        turnId = thread.Turns[0].Id,
                        role = "assistant",
                        contents = new[]
                        {
                            new { kind = "text", payload = new { text = "foreign answer" } }
                        }
                    }
                }
            }
        };
        await File.AppendAllTextAsync(
            path,
            JsonSerializer.Serialize(foreignBatch, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(
            path,
            thread.Turns,
            expectedThreadId: thread.Id);

        Assert.Equal(["projected request", "projected answer"], replay.Messages.Select(static message => message.Text));
        Assert.Contains(replay.Warnings!, warning =>
            warning.Code == "cross_thread_record" && warning.TurnId == thread.Turns[0].Id);
        Assert.Contains(thread.Turns[0].Id, Assert.IsAssignableFrom<IReadOnlySet<string>>(replay.FallbackTurnIds));
    }

    [Fact]
    public async Task ReplayModelHistory_MalformedOrdinaryLineReportsWarningAndContinues()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected request", "projected answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.User, "exact request"), new ChatMessage(ChatRole.Assistant, "exact answer")],
            thread.Turns[0].Id);
        var path = GetCanonicalPath(thread.Id, archived: false);
        await File.AppendAllTextAsync(path, "{ invalid json" + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(["exact request", "exact answer"], replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(replay.Warnings!, warning => warning.Code == "malformed_json");
    }

    [Fact]
    public async Task ReplayModelHistory_UnreadablePayloadRecoversEnvelopeForFallback()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected request", "projected answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var unreadableBatch = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            modelHistoryMessagesAppended = new
            {
                threadId = thread.Id,
                turnId = thread.Turns[0].Id,
                messages = "not-an-array"
            }
        };
        await File.AppendAllTextAsync(
            path,
            JsonSerializer.Serialize(unreadableBatch, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(["projected request", "projected answer"], replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(thread.Turns[0].Id, replay.FallbackTurnIds!);
        Assert.Contains(replay.Warnings!, warning =>
            warning.Code == "malformed_record" && warning.TurnId == thread.Turns[0].Id);
    }

    [Fact]
    public async Task ReplayModelHistory_NullMessagesFallsBackWholeTurnAndContinues()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected request", "projected answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var invalidBatch = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            modelHistoryMessagesAppended = new
            {
                threadId = thread.Id,
                turnId = thread.Turns[0].Id,
                messages = (object?)null
            }
        };
        await File.AppendAllTextAsync(path, JsonSerializer.Serialize(invalidBatch, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(["projected request", "projected answer"], replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(thread.Turns[0].Id, replay.FallbackTurnIds!);
        Assert.Contains(replay.Warnings!, warning => warning.Code == "invalid_model_batch");
    }

    [Fact]
    public async Task ReplayModelHistory_InconsistentEnvelopeFallsBackWholeTurn()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "projected request", "projected answer");
        await _store.SaveThreadAsync(thread);
        var path = GetCanonicalPath(thread.Id, archived: false);
        var inconsistentRecord = new
        {
            kind = RolloutKinds.ModelHistoryMessagesAppended,
            timestamp = DateTimeOffset.UtcNow,
            contextCompacted = new
            {
                threadId = thread.Id,
                coveredThroughTurnId = thread.Turns[0].Id,
                replacementHistory = Array.Empty<object>()
            }
        };
        await File.AppendAllTextAsync(path, JsonSerializer.Serialize(inconsistentRecord, SessionJsonOptions.Default) + Environment.NewLine);

        var replay = await new RolloutReplayer().ReplayModelHistoryAsync(path, thread.Turns);

        Assert.Equal(["projected request", "projected answer"], replay.Messages.Select(static message => message.Text));
        Assert.Equal(1, replay.RejectedRecords);
        Assert.Contains(thread.Turns[0].Id, replay.FallbackTurnIds!);
        Assert.Contains(replay.Warnings!, warning => warning.Code == "malformed_record");
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenCoveredTurnHasPostCheckpointSuffix_AppendsThatSuffix()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "raw request", "raw answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[0].Id,
            [new ChatMessage(ChatRole.Assistant, "compacted summary")],
            "auto",
            "partial",
            1000,
            100);
        await _store.AppendModelHistoryAsync(
            thread.Id,
            [new ChatMessage(ChatRole.Assistant, "same-turn suffix")],
            thread.Turns[0].Id);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["assistant:compacted summary", "assistant:same-turn suffix"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenNewestCheckpointSchemaIsUnsupported_UsesOlderCheckpoint()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "seed", "answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[0].Id,
            [new ChatMessage(ChatRole.Assistant, "older valid summary")],
            "manual",
            "partial",
            1000,
            100);
        var unsupportedCheckpoint = new
        {
            kind = RolloutKinds.ContextCompacted,
            timestamp = DateTimeOffset.UtcNow,
            contextCompacted = new
            {
                threadId = thread.Id,
                coveredThroughTurnId = thread.Turns[0].Id,
                checkpointId = "unsupported_checkpoint",
                trigger = "manual",
                mode = "partial",
                tokensBefore = 1000,
                tokensAfter = 100,
                createdAt = DateTimeOffset.UtcNow,
                replacementHistory = new[]
                {
                    new
                    {
                        schemaVersion = 999,
                        role = "assistant",
                        contents = Array.Empty<object>()
                    }
                }
            }
        };
        await File.AppendAllTextAsync(
            GetCanonicalPath(thread.Id, archived: false),
            JsonSerializer.Serialize(unsupportedCheckpoint, SessionJsonOptions.Default) + Environment.NewLine);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["assistant:older valid summary"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task CommitTurnAsync_IncrementalBaseline_AppendsTurnCompletedWithoutTurnStateReplaced()
    {
        var thread = CreateThread();
        var turn = new SessionTurn
        {
            Id = SessionIdGenerator.NewTurnId(1),
            ThreadId = thread.Id,
            Status = TurnStatus.Running,
            StartedAt = DateTimeOffset.UtcNow
        };
        var userItem = new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(1),
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            Payload = new UserMessagePayload { Text = "hello" }
        };
        turn.Input = userItem;
        turn.Items.Add(userItem);
        thread.Turns.Add(turn);
        await _store.SaveThreadAsync(thread);

        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(2),
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            Payload = new AgentMessagePayload { Text = "world" }
        });
        turn.Status = TurnStatus.Completed;
        turn.CompletedAt = DateTimeOffset.UtcNow;
        turn.SampledModel = new SampledTurnModel(new ContextHandoffEndpoint("openai", "gpt-5"), 2);
        thread.LastActiveAt = turn.CompletedAt.Value;

        await _store.CommitTurnAsync(new TurnPersistenceCommit(
            thread,
            turn,
            [new ChatMessage(ChatRole.User, "hello"), new ChatMessage(ChatRole.Assistant, "world")],
            Compaction: null));

        var lines = File.ReadAllLines(GetCanonicalPath(thread.Id, archived: false));
        Assert.DoesNotContain(lines, line => line.Contains("\"kind\":\"turn_state_replaced\"", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.Contains("\"kind\":\"turn_completed\"", StringComparison.Ordinal));

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        var loadedTurn = Assert.Single(Assert.IsType<SessionThread>(loaded).Turns);
        Assert.Equal(TurnStatus.Completed, loadedTurn.Status);
        Assert.Equal(2, loadedTurn.Items.Count);
        Assert.Equal("gpt-5", loadedTurn.SampledModel?.Identity.Model);
    }

    [Fact]
    public async Task SaveThreadAsync_CapsOversizedCommandOutputAndToolPayloadsInRollout()
    {
        var thread = CreateThread();
        var turn = new SessionTurn
        {
            Id = SessionIdGenerator.NewTurnId(1),
            ThreadId = thread.Id,
            Status = TurnStatus.Completed,
            StartedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow
        };
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(1),
            TurnId = turn.Id,
            Type = ItemType.CommandExecution,
            Status = ItemStatus.Completed,
            Payload = new CommandExecutionPayload
            {
                Command = "cat huge.log",
                AggregatedOutput = new string('A', 200 * 1024)
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(2),
            TurnId = turn.Id,
            Type = ItemType.ToolResult,
            Status = ItemStatus.Completed,
            InvocationOrigin = "code_mode",
            InvocationSourceId = "cell_1",
            FreeformCall = true,
            Payload = new ToolResultPayload
            {
                CallId = "call_1",
                ToolName = "WriteFile",
                ProviderFlatName = "WriteFile",
                Result = new string('B', 200 * 1024),
                StructuredContent = new System.Text.Json.Nodes.JsonObject
                {
                    ["kind"] = "fileChange",
                    ["changes"] = new System.Text.Json.Nodes.JsonArray
                    {
                        new System.Text.Json.Nodes.JsonObject
                        {
                            ["path"] = "large.txt",
                            ["diff"] = new string('D', 80 * 1024)
                        }
                    }
                },
                Success = true
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = turn.Id,
            Type = ItemType.ToolCall,
            Status = ItemStatus.Completed,
            Payload = new ToolCallPayload
            {
                CallId = "call_2",
                ToolName = "WriteFile",
                ProviderFlatName = "WriteFile",
                Arguments = new System.Text.Json.Nodes.JsonObject
                {
                    ["content"] = new string('C', 400 * 1024)
                }
            }
        });
        turn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(4),
            TurnId = turn.Id,
            Type = ItemType.McpToolCall,
            Status = ItemStatus.Completed,
            Payload = new McpToolCallPayload
            {
                Server = "docs",
                ToolName = "fetch",
                ProviderFlatName = "docs__fetch",
                CallId = "call_3",
                Arguments = new System.Text.Json.Nodes.JsonObject
                {
                    ["body"] = new string('E', 300 * 1024)
                },
                Content = new System.Text.Json.Nodes.JsonArray
                {
                    new System.Text.Json.Nodes.JsonObject
                    {
                        ["type"] = "text",
                        ["text"] = new string('F', 120 * 1024)
                    }
                },
                ErrorMessage = new string('G', 100 * 1024)
            }
        });
        thread.Turns.Add(turn);
        await _store.SaveThreadAsync(thread);

        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        var loadedTurn = Assert.Single(Assert.IsType<SessionThread>(loaded).Turns);
        var cmd = loadedTurn.Items[0].AsCommandExecution!;
        Assert.True(cmd.Truncated);
        Assert.Equal(200 * 1024, cmd.OriginalOutputChars);
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(cmd.AggregatedOutput) <= RolloutPersistencePolicy.CommandOutputMaxBytes);

        var toolResultItem = loadedTurn.Items[1];
        Assert.Equal("code_mode", toolResultItem.InvocationOrigin);
        Assert.Equal("cell_1", toolResultItem.InvocationSourceId);
        Assert.True(toolResultItem.FreeformCall);
        var toolResult = toolResultItem.AsToolResult!;
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(toolResult.Result) <= RolloutPersistencePolicy.ToolResultMaxBytes);
        Assert.Equal("fileChange", toolResult.StructuredContent!["kind"]!.GetValue<string>());

        var toolCall = loadedTurn.Items[2].AsToolCall!;
        Assert.True(toolCall.Arguments!["_truncated"]!.GetValue<bool>());

        var mcpCall = loadedTurn.Items[3].AsMcpToolCall!;
        Assert.True(mcpCall.Arguments!["_truncated"]!.GetValue<bool>());
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(mcpCall.Content![0]!["text"]!.GetValue<string>()) <= RolloutPersistencePolicy.ToolResultMaxBytes);
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(mcpCall.ErrorMessage!) <= RolloutPersistencePolicy.ToolErrorMaxBytes);
    }

    [Fact]
    public async Task CompressColdRolloutsAsync_CompressesAgedThreads_ReadsTransparently_AndMaterializesOnWrite()
    {
        var cold = CreateThread();
        AddTurnWithMessages(cold, "cold question", new string('z', 16 * 1024));
        await _store.SaveThreadAsync(cold);
        await _store.AppendModelHistoryAsync(
            cold.Id,
            [new ChatMessage(ChatRole.User, "cold question"), new ChatMessage(ChatRole.Assistant, "cold answer")],
            cold.Turns[0].Id);

        var recent = CreateThread();
        AddTurnWithMessages(recent, "recent question", "recent answer");
        await _store.SaveThreadAsync(recent);
        await _store.FlushAndCloseAsync();

        var now = new DateTimeOffset(2026, 12, 23, 12, 0, 0, TimeSpan.Zero);
        var coldPlainPath = GetCanonicalPath(cold.Id, archived: false);
        var recentPlainPath = GetCanonicalPath(recent.Id, archived: false);
        File.SetLastWriteTimeUtc(coldPlainPath, now.AddDays(-10).UtcDateTime);
        File.SetLastWriteTimeUtc(recentPlainPath, now.AddDays(-1).UtcDateTime);

        var compressedCount = await _store.CompressColdRolloutsAsync(now: now);

        Assert.Equal(1, compressedCount);
        var coldCompressedPath = coldPlainPath + ".gz";
        Assert.False(File.Exists(coldPlainPath));
        Assert.True(File.Exists(coldCompressedPath));
        Assert.True(File.Exists(recentPlainPath));

        await using var freshStore = new ThreadStore(_root);
        var listedCompressed = await freshStore.ListThreadsAsync(new ThreadListQuery
        {
            Identity = new SessionIdentity { ChannelName = "cli", UserId = "local" },
            Scope = ThreadDiscoveryScope.Workspace
        });
        Assert.Contains(listedCompressed.Items, t => t.Id == cold.Id);

        var loaded = await _store.LoadThreadAsync(cold.Id);
        Assert.NotNull(loaded);
        Assert.Single(loaded.Turns);
        Assert.Contains("cold question", loaded.Turns[0].Items[0].AsUserMessage!.Text);

        var history = await _store.LoadModelHistoryAsync(cold.Id);
        Assert.Equal(2, history.Count);
        Assert.Equal("cold answer", history[1].Text);

        var directRead = await new SessionRolloutReader().ReadAsync(coldCompressedPath);
        Assert.NotNull(directRead);
        Assert.Single(directRead.Turns);

        using (var conn = _store.StateDatabase.OpenConnection())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM threads WHERE thread_id = $id; DELETE FROM thread_history_projection_state WHERE thread_id = $id";
            cmd.Parameters.AddWithValue("$id", cold.Id);
            cmd.ExecuteNonQuery();
        }
        var rediscovered = await freshStore.ListThreadsAsync(new ThreadListQuery
        {
            Identity = new SessionIdentity { ChannelName = "cli", UserId = "local" },
            Scope = ThreadDiscoveryScope.Workspace
        });
        Assert.Contains(rediscovered.Items, t => t.Id == cold.Id);
        var rebuilt = await freshStore.LoadThreadAsync(cold.Id);
        Assert.NotNull(rebuilt);
        Assert.Single(rebuilt.Turns);

        var secondTurn = new SessionTurn
        {
            Id = SessionIdGenerator.NewTurnId(2),
            ThreadId = cold.Id,
            Status = TurnStatus.Completed,
            StartedAt = now,
            CompletedAt = now
        };
        secondTurn.Items.Add(new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(3),
            TurnId = secondTurn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            Payload = new UserMessagePayload { Text = "resumed follow-up" }
        });
        rebuilt.Turns.Add(secondTurn);
        rebuilt.LastActiveAt = now;
        await _store.CommitTurnAsync(new TurnPersistenceCommit(
            rebuilt,
            secondTurn,
            [new ChatMessage(ChatRole.User, "cold question"), new ChatMessage(ChatRole.Assistant, "cold answer"), new ChatMessage(ChatRole.User, "resumed follow-up")],
            Compaction: null));

        Assert.True(File.Exists(coldPlainPath));
        Assert.False(File.Exists(coldCompressedPath));

        var afterResume = await freshStore.LoadThreadAsync(cold.Id);
        Assert.NotNull(afterResume);
        Assert.Equal(2, afterResume.Turns.Count);
        Assert.Equal("resumed follow-up", afterResume.Turns[1].Items[0].AsUserMessage!.Text);

        File.SetLastWriteTimeUtc(coldPlainPath, now.AddDays(-10).UtcDateTime);
        Assert.Equal(1, await _store.CompressColdRolloutsAsync(now: now));
        Assert.True(File.Exists(coldCompressedPath));
        Assert.True(await _store.SetStoredThreadStatusAsync(afterResume, ThreadStatus.Archived, requireRollout: true));
        var archivedPlainPath = GetCanonicalPath(cold.Id, archived: true);
        Assert.True(File.Exists(archivedPlainPath));
        Assert.False(File.Exists(coldCompressedPath));
        AssertProjectionCheckpointsCurrent(cold.Id, archivedPlainPath);

        File.SetLastWriteTimeUtc(archivedPlainPath, now.AddDays(-10).UtcDateTime);
        Assert.Equal(1, await _store.CompressColdRolloutsAsync(now: now));
        var archivedCompressedPath = archivedPlainPath + ".gz";
        Assert.True(File.Exists(archivedCompressedPath));
        Assert.True(await _store.SetStoredThreadStatusAsync(afterResume, ThreadStatus.Active, requireRollout: true));
        Assert.True(File.Exists(coldPlainPath));
        Assert.False(File.Exists(archivedCompressedPath));
        AssertProjectionCheckpointsCurrent(cold.Id, coldPlainPath);

        using (var conn = _store.StateDatabase.OpenConnection())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "UPDATE threads SET projected_rollout_offset = 1 WHERE thread_id = $id";
            cmd.Parameters.AddWithValue("$id", cold.Id);
            cmd.ExecuteNonQuery();
        }
        File.SetLastWriteTimeUtc(coldPlainPath, now.AddDays(-10).UtcDateTime);
        Assert.Equal(1, await _store.CompressColdRolloutsAsync(now: now));
        using (var conn = _store.StateDatabase.OpenConnection())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT rollout_path, projected_rollout_offset FROM threads WHERE thread_id = $id";
            cmd.Parameters.AddWithValue("$id", cold.Id);
            using var reader = cmd.ExecuteReader();
            Assert.True(reader.Read());
            Assert.EndsWith(".jsonl.gz", reader.GetString(0), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(0L, reader.GetInt64(1));
        }

        _store.DeleteThread(cold.Id);
        Assert.False(File.Exists(coldCompressedPath));
    }

    private void AssertProjectionCheckpointsCurrent(string threadId, string expectedPath)
    {
        var expectedLength = new FileInfo(expectedPath).Length;
        using var conn = _store.StateDatabase.OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT t.rollout_path, t.projected_rollout_offset, s.rollout_path, s.projected_rollout_offset
            FROM threads t
            JOIN thread_history_projection_state s ON s.thread_id = t.thread_id
            WHERE t.thread_id = $id
            """;
        cmd.Parameters.AddWithValue("$id", threadId);
        using var reader = cmd.ExecuteReader();
        Assert.True(reader.Read());
        Assert.Equal(Path.GetFullPath(expectedPath), Path.GetFullPath(Path.Combine(_root, reader.GetString(0))), StringComparer.OrdinalIgnoreCase);
        Assert.Equal(expectedLength, reader.GetInt64(1));
        Assert.Equal(Path.GetFullPath(expectedPath), Path.GetFullPath(Path.Combine(_root, reader.GetString(2))), StringComparer.OrdinalIgnoreCase);
        Assert.Equal(expectedLength, reader.GetInt64(3));
    }

    [Fact]
    public async Task SaveTurnAsync_AppendsSingleAtomicReplacement_AndColdReplayUsesIt()
    {
        var thread = CreateThread();
        await _store.SaveThreadAsync(thread);
        AddTurnWithMessages(thread, "atomic request", "atomic answer");
        var turn = Assert.Single(thread.Turns);
        thread.LastActiveAt = turn.CompletedAt ?? turn.StartedAt;

        await _store.SaveTurnAsync(thread, turn);

        var records = File.ReadAllLines(GetCanonicalPath(thread.Id, archived: false));
        Assert.Single(records, line => line.Contains("\"kind\":\"turn_state_replaced\"", StringComparison.Ordinal));
        var loaded = await new ThreadStore(_root).LoadThreadAsync(thread.Id);
        var loadedTurn = Assert.Single(Assert.IsType<SessionThread>(loaded).Turns);
        Assert.Equal(TurnStatus.Completed, loadedTurn.Status);
        Assert.Equal("atomic request", loadedTurn.Input?.AsUserMessage?.Text);
        Assert.Equal("atomic answer", loadedTurn.Items.Last().AsAgentMessage?.Text);
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_AfterRollbackPastCheckpoint_RebuildsCheckpointWithoutRemovedTail()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "old seed", "old answer");
        AddTurnWithMessages(thread, "rolled back request", "rolled back answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[0].Id,
            [new ChatMessage(ChatRole.Assistant, "compacted summary")],
            "manual",
            "partial",
            1000,
            100);

        thread.Turns.RemoveAt(1);
        thread.LastActiveAt = DateTimeOffset.UtcNow;
        await _store.RollbackThreadAsync(thread, 1);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["assistant:compacted summary"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_AfterRollbackRemovesCoveredTurn_IgnoresCheckpoint()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "surviving seed", "surviving answer");
        AddTurnWithMessages(thread, "covered request", "covered answer");
        await _store.SaveThreadAsync(thread);
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[1].Id,
            [new ChatMessage(ChatRole.Assistant, "summary including removed turn")],
            "manual",
            "partial",
            1000,
            100);

        thread.Turns.RemoveAt(1);
        thread.LastActiveAt = DateTimeOffset.UtcNow;
        await _store.RollbackThreadAsync(thread, 1);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["user:surviving seed", "assistant:surviving answer"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_WhenCheckpointHistoryIsInvalid_FallsBackToRolloutHistory()
    {
        var thread = CreateThread();
        AddTurnWithMessages(thread, "seed", "answer");
        await _store.SaveThreadAsync(thread);
        var badCheckpoint = new
        {
            kind = RolloutKinds.ContextCompacted,
            timestamp = DateTimeOffset.UtcNow,
            contextCompacted = new
            {
                threadId = thread.Id,
                coveredThroughTurnId = thread.Turns[0].Id,
                checkpointId = "bad_checkpoint",
                trigger = "manual",
                mode = "partial",
                tokensBefore = 1000,
                tokensAfter = 100,
                createdAt = DateTimeOffset.UtcNow,
                replacementHistory = new { invalid = true }
            }
        };
        await File.AppendAllTextAsync(
            GetCanonicalPath(thread.Id, archived: false),
            JsonSerializer.Serialize(badCheckpoint, SessionJsonOptions.Default) + Environment.NewLine);

        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            ["user:seed", "assistant:answer"],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Fact]
    public async Task LoadOrCreateSessionAsync_ForkCheckpointAfterDeletedSession_RebuildsReplacementHistoryPlusSuffix()
    {
        var thread = CreateThread();
        thread.ForkedFromId = "thread_source";
        AddTurnWithMessages(thread, "raw before compact", "raw answer");
        AddTurnWithMessages(thread, "covered raw request", "covered raw answer");
        AddTurnWithMessages(thread, "after compact", "after answer");
        await _store.SaveThreadAsync(thread);
        var replacementHistory = new[]
        {
            new ChatMessage(ChatRole.User, "compacted summary"),
            new ChatMessage(ChatRole.Assistant, "summary answer")
        };
        await _store.AppendCompactionCheckpointAsync(
            thread.Id,
            thread.Turns[1].Id,
            replacementHistory,
            "fork",
            "partial",
            10_000,
            100);
        var session = await new ThreadStore(_root).LoadOrCreateSessionAsync(CreateAgent(), thread.Id);

        Assert.Equal(
            [
                "user:compacted summary",
                "assistant:summary answer",
                "user:after compact",
                "assistant:after answer"
            ],
            await ExtractHistoryAsync(CreateAgent(), session));
    }

    [Theory]
    [InlineData(ThreadGoalStatus.Paused, GoalAccountingMode.ActiveOnly, false)]
    [InlineData(ThreadGoalStatus.Blocked, GoalAccountingMode.ActiveOnly, false)]
    [InlineData(ThreadGoalStatus.UsageLimited, GoalAccountingMode.ActiveOnly, false)]
    [InlineData(ThreadGoalStatus.Complete, GoalAccountingMode.ActiveOnly, false)]
    [InlineData(ThreadGoalStatus.Complete, GoalAccountingMode.ActiveOrComplete, true)]
    [InlineData(ThreadGoalStatus.Blocked, GoalAccountingMode.ActiveOrStopped, true)]
    public async Task AccountThreadGoalUsageAsync_HonorsTheAccountingMode(
        ThreadGoalStatus status,
        GoalAccountingMode mode,
        bool expectUpdated)
    {
        var goal = NewGoal(status);
        await _store.SaveThreadAsync(CreateThread(goal.ThreadId));
        await _store.UpsertThreadGoalAsync(goal);

        var outcome = await _store.AccountThreadGoalUsageAsync(goal.ThreadId, goal.GoalId, Usage(7), 3, mode);

        var loaded = await _store.GetThreadGoalAsync(goal.ThreadId);
        Assert.Equal(expectUpdated, outcome.Updated);
        Assert.NotNull(loaded);
        Assert.Equal(expectUpdated ? 7 : 0, loaded.TokensUsed.TotalTokens);
        Assert.Equal(status, loaded.Status);
    }

    [Fact]
    public async Task AccountThreadGoalUsageAsync_StaleGoalId_DoesNotMutateCurrentGoal()
    {
        var goal = NewGoal(ThreadGoalStatus.Active);
        await _store.SaveThreadAsync(CreateThread(goal.ThreadId));
        await _store.UpsertThreadGoalAsync(goal);

        var outcome = await _store.AccountThreadGoalUsageAsync(
            goal.ThreadId,
            "goal_stale",
            Usage(9),
            2,
            GoalAccountingMode.ActiveOnly);

        var loaded = await _store.GetThreadGoalAsync(goal.ThreadId);
        Assert.False(outcome.Updated);
        Assert.NotNull(loaded);
        Assert.Equal(0, loaded.TokensUsed.TotalTokens);
        Assert.Equal(goal.GoalId, loaded.GoalId);
    }

    [Fact]
    public async Task AccountThreadGoalUsageAsync_BudgetCrossing_ChangesActiveGoalToBudgetLimited()
    {
        var goal = NewGoal(ThreadGoalStatus.Active) with { TokenBudget = 10 };
        await _store.SaveThreadAsync(CreateThread(goal.ThreadId));
        await _store.UpsertThreadGoalAsync(goal);

        var outcome = await _store.AccountThreadGoalUsageAsync(
            goal.ThreadId,
            goal.GoalId,
            Usage(12),
            6,
            GoalAccountingMode.ActiveOnly);

        Assert.True(outcome.Updated);
        Assert.Equal(12, outcome.Goal?.TokensUsed.TotalTokens);
        Assert.Equal(6, outcome.Goal?.TimeUsedSeconds);
        Assert.Equal(ThreadGoalStatus.BudgetLimited, outcome.Goal?.Status);
    }

    private static SessionThread CreateThread(string? id = null) => new()
    {
        Id = id ?? SessionIdGenerator.NewThreadId(),
        WorkspacePath = "/workspace",
        UserId = "user1",
        OriginChannel = "console",
        Status = ThreadStatus.Active,
        CreatedAt = DateTimeOffset.UtcNow,
        LastActiveAt = DateTimeOffset.UtcNow,
        HistoryMode = HistoryMode.Server
    };

    private static ThreadGoal NewGoal(ThreadGoalStatus status) => new()
    {
        ThreadId = SessionIdGenerator.NewThreadId(),
        GoalId = SessionIdGenerator.NewGoalId(),
        Objective = $"Goal {Guid.NewGuid():N}",
        Status = status,
        TokensUsed = new TokenUsageInfo(),
        TimeUsedSeconds = 0,
        CreatedAt = DateTimeOffset.UtcNow,
        UpdatedAt = DateTimeOffset.UtcNow
    };

    private static TokenUsageInfo Usage(long total) => new()
    {
        InputTokens = total,
        TotalTokens = total
    };

    private static SessionThread CloneThreadSnapshotForTest(SessionThread thread)
    {
        var json = JsonSerializer.Serialize(thread, SessionJsonOptions.Default);
        return JsonSerializer.Deserialize<SessionThread>(json, SessionJsonOptions.Default)!;
    }

    private static ChatClientAgent CreateAgent()
        => new TestChatClient().AsAIAgent();

    private static Task<List<string>> ExtractHistoryAsync(ChatClientAgent _, List<ChatMessage> session)
    {
        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));

        var history = new List<string>();
        foreach (var message in chatHistory)
        {
            history.Add($"{message.Role}:{message.Text}");
        }

        return Task.FromResult(history);
    }

    private static List<string> FormatHistoryWithContents(List<ChatMessage> session)
    {
        Assert.True(session.TryGetInMemoryChatHistory(
            out var chatHistory,
            jsonSerializerOptions: SessionPersistenceJsonOptions.Default));

        return chatHistory.Select(message =>
        {
            var text = string.Concat(message.Contents.Select(content => content switch
            {
                TextContent tc => tc.Text,
                TextReasoningContent rc => $"reasoning:{rc.Text}",
                FunctionCallContent fc => $"function_call:{fc.Name}:{fc.CallId}",
                FunctionResultContent fr => $"function_result:{fr.CallId}:{fr.Result}",
                _ => content.ToString() ?? string.Empty
            }));
            return $"{message.Role}:{text}";
        }).ToList();
    }

    private static void AddTurnWithMessages(
        SessionThread thread,
        string userText,
        string agentText,
        TurnStatus status = TurnStatus.Completed)
    {
        var turn = new SessionTurn
        {
            Id = SessionIdGenerator.NewTurnId(thread.Turns.Count + 1),
            ThreadId = thread.Id,
            Status = status,
            StartedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow
        };

        var userItem = new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(1),
            TurnId = turn.Id,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new UserMessagePayload { Text = userText }
        };
        turn.Input = userItem;
        turn.Items.Add(userItem);

        var agentItem = new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(2),
            TurnId = turn.Id,
            Type = ItemType.AgentMessage,
            Status = ItemStatus.Completed,
            CreatedAt = DateTimeOffset.UtcNow,
            CompletedAt = DateTimeOffset.UtcNow,
            Payload = new AgentMessagePayload { Text = agentText }
        };
        turn.Items.Add(agentItem);

        thread.Turns.Add(turn);
        thread.LastActiveAt = DateTimeOffset.UtcNow;
    }

    private static SessionItem CreateForkNotice(SessionTurn turn, int seq) => new()
    {
        Id = SessionIdGenerator.NewItemId(seq),
        TurnId = turn.Id,
        Type = ItemType.SystemNotice,
        Status = ItemStatus.Completed,
        CreatedAt = DateTimeOffset.UtcNow,
        CompletedAt = DateTimeOffset.UtcNow,
        Payload = new SystemNoticePayload
        {
            Kind = "forked"
        }
    };

    private static QueuedTurnInput CreateQueuedInput(string threadId, string text) => new()
    {
        Id = SessionIdGenerator.NewQueuedInputId(),
        ThreadId = threadId,
        NativeInputParts = [new SessionInputPart { Type = "text", Text = text }],
        MaterializedInputParts = [new SessionInputPart { Type = "text", Text = text }],
        DisplayText = text,
        Status = "queued",
        CreatedAt = DateTimeOffset.UtcNow
    };

    private string GetCanonicalPath(string threadId, bool archived)
        => Path.Combine(_root, "threads", archived ? "archived" : "active", $"{threadId}.jsonl");

    private SqliteConnection OpenStateConnection()
    {
        var connection = new SqliteConnection(
            new SqliteConnectionStringBuilder
            {
                DataSource = Path.Combine(_root, "state.db"),
                Mode = SqliteOpenMode.ReadWrite
            }.ToString());
        connection.Open();
        return connection;
    }

    private sealed class TestChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("ok")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")]);
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
