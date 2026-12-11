using DotCraft.Context;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Context.Compaction;

public sealed partial class CompactionPipelineTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SnapshotToolCallWithoutText_RetriesOnceWithIndependentTextRequest(bool preserveTail)
    {
        var cfg = DefaultConfig();
        cfg.KeepRecentMinGroups = preserveTail ? 1 : int.MaxValue;
        cfg.KeepRecentMinTokens = 1;
        var chat = new SequenceChatClient(
            AssistantCall("unanswered-call"),
            new ChatMessage(ChatRole.Assistant, "<summary>recovered summary</summary>"));
        var pipeline = new CompactionPipeline(cfg, chat);
        var invocations = 0;
        var readFile = AIFunctionFactory.Create(() => ++invocations, name: "ReadFile");
        ChatMessage[] history =
        [
            new(ChatRole.User, "The release codename is Juniper."),
            AssistantCall("prior-call"),
            ToolResult("prior-call", "target version: 42"),
            new(ChatRole.Assistant, "latest answer")
        ];
        var snapshot = PromptRequestSnapshot.Capture(
            history, new ChatOptions { Instructions = "base instructions", Tools = [readFile] }, threadId: "thread-1");

        var result = preserveTail
            ? await pipeline.TryAutoCompactHistoryAsync(history, "thread-1", cfg.BlockingLimit(), null, CancellationToken.None, snapshot)
            : await pipeline.TryManualCompactHistoryAsync(history, "thread-1", null, CancellationToken.None, snapshot: snapshot);

        Assert.Equal(CompactionOutcome.Partial, result.Status.Outcome);
        Assert.Contains("recovered summary", result.Messages[0].Text);
        Assert.Equal(0, invocations);
        Assert.Equal(2, chat.CallCount);
        var (cached, cachedOptions) = chat.Requests[0];
        Assert.Equal(snapshot.MessageFingerprint, MessageTokenEstimator.ComputePrefixFingerprint(cached, history.Length));
        Assert.Equal("ReadFile", Assert.Single(cachedOptions?.Tools ?? []).Name);

        var (trimmed, trimmedOptions) = chat.Requests[1];
        Assert.Empty(trimmedOptions?.Tools ?? []);
        Assert.Contains(trimmed, message => message.Role == ChatRole.User && message.Text == history[0].Text);
        var content = trimmed.SelectMany(message => message.Contents).ToArray();
        Assert.Equal("prior-call", Assert.Single(content.OfType<FunctionCallContent>()).CallId);
        var priorResult = Assert.Single(content.OfType<FunctionResultContent>());
        Assert.Equal("prior-call", priorResult.CallId);
        Assert.Equal("target version: 42", priorResult.Result);
    }

    [Fact]
    public async Task SnapshotToolCallFollowedByEmptyFullSummary_LeavesHistoryIntact()
    {
        var chat = new SequenceChatClient(AssistantCall("unanswered-call"), new ChatMessage(ChatRole.Assistant, ""));
        var pipeline = new CompactionPipeline(DefaultConfig(), chat);
        ChatMessage[] history = [new(ChatRole.User, "original request")];
        var tool = AIFunctionFactory.Create(() => "unused", name: "ReadFile");
        var snapshot = PromptRequestSnapshot.Capture(history, new ChatOptions { Tools = [tool] });

        var result = await pipeline.TryManualCompactHistoryAsync(
            history, "thread-1", null, CancellationToken.None, snapshot: snapshot);

        Assert.Equal(2, chat.CallCount);
        Assert.Equal(CompactionOutcome.Failed, result.Status.Outcome);
        Assert.Equal("original request", Assert.Single(result.Messages).Text);
    }
}
