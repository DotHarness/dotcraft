using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

#pragma warning disable OPENAI001

namespace DotCraft.Tests.Agents;

public sealed partial class OpenAIResponsesToolSearchChatClientTests
{
    [Fact]
    public async Task Precompute_FreezesCommittedSamplingPrefixAndClosesNativeCallWithOnlyTheUncoveredResult()
    {
        var context = CreateHistory(ProviderHistorySnapshot.Empty("window_1"), []);
        IProviderPrecomputeBridge bridge = context;
        Lazy<ProviderNativeCompactionInput?>? capture = null;
        using var scope = ProviderRequestContextScope.Push(new ProviderRequestContext(
            context.ConversationIdentity, context, context)
        {
            OnSamplingHistoryPrepared = _ => capture = bridge.CapturePrecomputeInput()
        });
        using var client = CreateClient(new FakeChatClient(new ChatResponse()), new FakeToolSearchTransport(
            CreateStreamingUpdate("""
                {"type":"response.output_item.done","sequence_number":1,"output_index":0,
                 "item":{"type":"reasoning","id":"rs_raw","summary":[],"content":[],"encrypted_content":"opaque"}}
                """),
            CreateFunctionCallDoneUpdate(2, 1, "fc_native", "call_1", "inspect")));
        var user = new ChatMessage(ChatRole.User, "private question");
        await CollectStreamingAsync(client.GetStreamingResponseAsync([user]));

        var captured = capture?.Value;
        Assert.NotNull(captured);
        Assert.NotNull(captured.PrecomputeBoundary);
        Assert.DoesNotContain(user.Text, captured.PrecomputeBoundary);
        var ledger = context.CaptureSnapshot();
        Assert.Equal(ledger.Entries[0].EntryId, Assert.Single(captured.Items).EntryId);
        Assert.Equal(3, ledger.Entries.Count);
        var prepared = await new OpenAIResponsesCompactor("gpt-test", false, new CompactTransport())
            .CompactAsync(captured, [user], null, default);

        var assistant = new ChatMessage(ChatRole.Assistant,
            [new FunctionCallContent("call_1", "inspect", new Dictionary<string, object?>())]);
        context.MarkProjectionCovered([user, assistant]);
        Assert.Null(await bridge.TryMergePrecomputedAsync(captured.PrecomputeBoundary, prepared,
            ProviderCompactionPhase.MidTurn, [user, assistant], null, default));

        var result = new ChatMessage(ChatRole.Tool, [new FunctionResultContent("call_1", "actual result")]);
        var options = new ChatOptions { Instructions = "current request overhead" };
        ChatMessage[] messages = [user, assistant, result];
        var merged = await bridge.TryMergePrecomputedAsync(captured.PrecomputeBoundary, prepared,
            ProviderCompactionPhase.MidTurn, messages, options, default);

        Assert.NotNull(merged);
        var items = merged.Items.Select(item => item.Payload).ToArray();
        Assert.Equal(["message", "compaction", "reasoning", "function_call", "function_call_output"],
            items.Select(item => item.GetProperty("type").GetString()));
        Assert.Equal(ledger.Entries[1].Item.GetRawText(), items[2].GetRawText());
        Assert.Equal(ledger.Entries[2].Item.GetRawText(), items[3].GetRawText());
        Assert.Null(result.Contents[0].AdditionalProperties);
        Assert.Equal("actual result", items[4].GetProperty("output").GetString());
        Assert.Equal("call_1", items[4].GetProperty("call_id").GetString());
        Assert.Equal(OpenAIResponsesNativeTokenEstimator.Estimate(items, [], options), merged.EstimatedTokensAfter);
        Assert.Equal(messages.Length, merged.CoveredMessageCount);
        Assert.Equal("turn_1", merged.CoveredThroughTurnId);
        Assert.Equal(3, context.CaptureSnapshot().Entries.Count);
        Assert.False(context.IsNativeCompacted);

        await context.ReplaceAsync(merged, default);
        var next = await context.PrepareInputAsync(messages, options, default);
        Assert.Equal(items.Length, next.Input.Count);
        Assert.Null(await bridge.TryMergePrecomputedAsync(captured.PrecomputeBoundary, prepared,
            ProviderCompactionPhase.MidTurn, messages, options, default));
    }

    [Fact]
    public async Task Precompute_PreservesRawSuffixAndMapsParallelResultsByNativeCallKind()
    {
        var prefix = ProviderHistorySnapshot.Empty("window_1");
        var user = new ChatMessage(ChatRole.User, "start");
        var first = CreateHistory(prefix, []);
        await first.PrepareInputAsync([user], null, default);
        var input = first.CapturePrecomputeInput()!.Value!;
        var snapshot = first.CaptureSnapshot();
        ProviderHistoryEntry[] suffix =
        [
            NativeEntry("search", """{"type":"tool_search_call","execution":"client","call_id":"s","id":"tsc_1","future":42}"""),
            NativeEntry("custom", """{"type":"custom_tool_call","name":"process","call_id":"c","id":"ctc_1","input":"raw"}""")
        ];
        var assistant = new ChatMessage(ChatRole.Assistant,
        [
            new FunctionCallContent("s", "search", new Dictionary<string, object?>()),
            new FunctionCallContent("c", "process", new Dictionary<string, object?>())
        ]);
        var current = CreateHistory(snapshot with { Entries = [.. snapshot.Entries, .. suffix] }, [user], "turn_2");
        current.MarkProjectionCovered([user, assistant]);
        ChatMessage[] messages =
        [
            user, assistant,
            new(ChatRole.Tool, [new FunctionResultContent("s", "no matches")]),
            new(ChatRole.Tool, [new FunctionResultContent("c", "done")])
        ];
        var merged = await current.TryMergePrecomputedAsync(input.PrecomputeBoundary!, Prepared(input),
            ProviderCompactionPhase.MidTurn, messages, null, default);

        Assert.NotNull(merged);
        Assert.Equal(3, merged.CoveredMessageCount);
        Assert.Equal("turn_2", merged.CoveredThroughTurnId);
        Assert.Equal(suffix.Select(entry => entry.Item.GetRawText()),
            merged.Items.Skip(2).Take(2).Select(item => item.Payload.GetRawText()));
        Assert.Equal(["tool_search_output", "custom_tool_call_output"],
            merged.Items.Skip(4).Select(item => item.Payload.GetProperty("type").GetString()));
    }

    [Fact]
    public async Task Precompute_ReplayKeepsOnlySurvivingSuffixAndPreTurnLeavesNewUserUncovered()
    {
        var records = new List<ThreadRolloutRecord>();
        var first = CreateHistory(ProviderHistorySnapshot.Empty("window_1"), [], records: records);
        var original = new ChatMessage(ChatRole.User, "first");
        await first.PrepareInputAsync([original], null, default);
        var input = first.CapturePrecomputeInput()!.Value!;
        var followUp = new ChatMessage(ChatRole.User, "follow up");
        await first.PrepareInputAsync([original, followUp], null, default);
        var second = CreateHistory(first.CaptureSnapshot(), [original, followUp], "turn_2", records);
        await second.PrepareInputAsync([original, followUp, new ChatMessage(ChatRole.User, "rolled back")], null, default);

        var replay = ProviderHistoryReplayer.Replay("thread_1", "window_1", new HashSet<string> { "turn_1" },
            JsonSerializer.Deserialize<List<ThreadRolloutRecord>>(JsonSerializer.Serialize(records))!);
        var resumed = CreateHistory(replay, [original, followUp], "turn_3", records);
        var pending = new ChatMessage(ChatRole.User, "new input");
        var merged = await resumed.TryMergePrecomputedAsync(input.PrecomputeBoundary!, Prepared(input),
            ProviderCompactionPhase.PreTurn, [original, followUp, pending], null, default);

        Assert.NotNull(merged);
        Assert.Equal("turn_1", merged.CoveredThroughTurnId);
        Assert.Equal(2, merged.CoveredMessageCount);
        Assert.Equal(3, merged.Items.Count);
        Assert.Equal(replay.Entries[1].Item.GetRawText(), merged.Items[^1].Payload.GetRawText());
        var restored = new ChatMessage(new ChatRole("developer"), "current context");
        await resumed.ReplaceAsync(merged with { InitialContext = [restored], CoveredMessageCount = 3 }, default);
        var installed = ProviderHistoryReplayer.Replay("thread_1", "window_1", new HashSet<string> { "turn_1" }, records);
        Assert.True(installed.IsNativeCompacted);
        Assert.NotEqual("window_1", installed.GenerationId);
        Assert.Equal("developer", installed.Entries[2].Item.GetProperty("role").GetString());
        Assert.Equal(followUp.Text, installed.Entries[3].Item.GetProperty("content")[0].GetProperty("text").GetString());
        var next = await resumed.PrepareInputAsync([original, followUp, restored, pending], null, default);
        Assert.Equal(5, next.Input.Count);
        Assert.Equal(pending.Text, next.Input[^1]!["content"]![0]!["text"]!.GetValue<string>());
    }

    [Fact]
    public async Task Precompute_RejectsRollbackStaleLedgerOrChangedContentEvenWhenLastEntryMatches()
    {
        ChatMessage[] messages = [new(ChatRole.User, "original"), new(ChatRole.User, "last")];
        var context = CreateHistory(ProviderHistorySnapshot.Empty("window_1"), []);
        await context.PrepareInputAsync(messages, null, default);
        var input = context.CapturePrecomputeInput()!.Value!;
        var snapshot = context.CaptureSnapshot();
        var first = snapshot.Entries[0];
        var last = snapshot.Entries[1];
        ProviderHistorySnapshot[] stale =
        [
            snapshot with { GenerationId = "other" },
            snapshot with { ContextWindowId = "other" },
            snapshot with { Entries = [first] },
            snapshot with { Entries = [new ProviderHistoryEntry { EntryId = "different", Item = first.Item }, last] },
            snapshot with { Entries = [NativeEntry(first.EntryId, """{"type":"message","role":"user","content":"changed"}"""), last] }
        ];
        foreach (var history in stale)
        {
            var resumed = CreateHistory(history, messages);
            Assert.Null(await resumed.TryMergePrecomputedAsync(input.PrecomputeBoundary!, Prepared(input),
                ProviderCompactionPhase.PostTurn, messages, null, default));
        }
        Assert.Null(await context.TryMergePrecomputedAsync("{", Prepared(input),
            ProviderCompactionPhase.PostTurn, messages, null, default));
        Assert.Null(await context.TryMergePrecomputedAsync(input.PrecomputeBoundary!, Prepared(input),
            ProviderCompactionPhase.Manual, messages, null, default));
    }

    [Theory]
    [InlineData("""{"type":"function_call","call_id":"a"}""")]
    [InlineData("""{"type":"custom_tool_call_output","call_id":"a"}""")]
    [InlineData("""{"type":"tool_search_call","execution":"client","call_id":"a"}""")]
    [InlineData("""{"type":"function_call","call_id":"a"}""", """{"type":"custom_tool_call_output","call_id":"a"}""")]
    [InlineData("""{"type":"function_call","call_id":"a"}""", """{"type":"function_call","call_id":"a"}""")]
    [InlineData("""{"type":"message","id":"msg_x"}""", """{"type":"message","id":"msg_x"}""")]
    public async Task Precompute_RejectsUnsafeGroupsOnEitherSideOfCut(string first, string? second = null)
    {
        var user = new ChatMessage(ChatRole.User, "hello");
        var context = CreateHistory(ProviderHistorySnapshot.Empty("window_1"), []);
        await context.PrepareInputAsync([user], null, default);
        var input = context.CapturePrecomputeInput()!.Value!;
        var snapshot = context.CaptureSnapshot();
        var entries = snapshot.Entries.ToList();
        entries.Add(NativeEntry("a", first));
        if (second != null)
            entries.Add(NativeEntry("b", second));
        var unsafeHistory = CreateHistory(snapshot with { Entries = entries }, [user]);
        await unsafeHistory.PrepareInputAsync([user], null, default);
        Assert.Null(unsafeHistory.CapturePrecomputeInput()?.Value);
        Assert.Null(await unsafeHistory.TryMergePrecomputedAsync(input.PrecomputeBoundary!, Prepared(input),
            ProviderCompactionPhase.PreTurn, [user], null, default));
    }

    private static OpenAIResponsesProviderHistoryContext CreateHistory(
        ProviderHistorySnapshot snapshot, IReadOnlyList<ChatMessage> covered, string turn = "turn_1",
        List<ThreadRolloutRecord>? records = null) =>
        new(new ProviderConversationIdentity("thread_1", "thread_1", null, null, turn, snapshot.ContextWindowId,
                ProviderRequestKind.Turn, 1, "test", null), "openai", snapshot, covered,
            (payload, _) =>
            {
                records?.Add(new ThreadRolloutRecord
                {
                    Kind = RolloutKinds.ProviderHistoryItemsAppended,
                    ProviderHistoryItemsAppended = payload
                });
                return Task.CompletedTask;
            },
            (payload, _) =>
            {
                records?.Add(new ThreadRolloutRecord
                {
                    Kind = RolloutKinds.ProviderHistoryReplaced,
                    ProviderHistoryReplaced = payload
                });
                return Task.CompletedTask;
            }, abortAsync: null);

    private static ProviderHistoryEntry NativeEntry(string id, string json) =>
        new() { EntryId = id, Item = JsonSerializer.Deserialize<JsonElement>(json) };

    private static ProviderNativeCompactionReplacement Prepared(ProviderNativeCompactionInput input) =>
        new(ProviderHistorySchema.OpenAIResponsesProtocol,
            [input.Items[0], new ProviderHistoryItem("compact", CompactItem)],
            input.CoveredMessageCount, input.CoveredThroughTurnId, 1);

    private static readonly JsonElement CompactItem =
        JsonSerializer.SerializeToElement(new { type = "compaction", encrypted_content = "opaque" });

    private sealed class CompactTransport : IChatGptResponsesCompactTransport
    {
        public Task<ChatGptResponsesCompactResponse> CompactAsync(
            ChatGptResponsesCompactRequest requestBody, CancellationToken cancellationToken) =>
            Task.FromResult(new ChatGptResponsesCompactResponse { Output = [CompactItem] });
    }
}
