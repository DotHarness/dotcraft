using DotCraft.Agents;
using DotCraft.Context;
using DotCraft.Context.Compaction;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Context.Compaction;

public sealed class PartialCompactorPreparationTests
{
    [Fact]
    public async Task PrepareReplaysSnapshotButRestoreUsesOnlyCoveredConversationAndCurrentTail()
    {
        using var client = new SummaryClient(new TextContent("<analysis>draft</analysis><summary>handoff</summary>"));
        var compactor = CreateCompactor(client);
        var tool = AIFunctionFactory.Create(() => "ok", name: "Inspect");
        var call = new FunctionCallContent("call", "Inspect");
        ChatMessage[] history =
        [
            AgentInstructionsHistory.Create("workspace"),
            new(ChatRole.User, "check"),
            new(ChatRole.Assistant, (IList<AIContent>)[call]),
            new(ChatRole.Tool, (IList<AIContent>)[new FunctionResultContent("call", "ok")]),
            new(ChatRole.User, "continue"),
            AgentInstructionsHistory.Create("more context"),
            new(ChatRole.Assistant, "retained"),
            new(ChatRole.User, "original tail")
        ];
        var snapshot = PromptRequestSnapshot.Capture(history, new ChatOptions
        {
            Instructions = "stable base",
            Tools = [tool],
            MaxOutputTokens = 8_000
        });

        var prepared = await compactor.PrepareAsync(snapshot, CancellationToken.None);

        Assert.NotNull(prepared);
        Assert.Equal(4, prepared.PrefixCount);
        Assert.DoesNotContain("draft", prepared.FormattedSummary);
        Assert.Equal(snapshot.Messages.Count + 1, client.Messages.Length);
        Assert.Equal(snapshot.MessageFingerprint,
            MessageTokenEstimator.ComputePrefixFingerprint(client.Messages, snapshot.Messages.Count));
        Assert.Equal(snapshot.BaseInstructions, client.Options?.Instructions);
        Assert.Same(tool, Assert.Single(client.Options?.Tools ?? []));
        Assert.Equal(256, client.Options?.MaxOutputTokens);

        ChatMessage[] current =
        [
            .. history[1..5],
            history[6],
            AgentInstructionsHistory.Create("updated context"),
            new(ChatRole.User, "changed tail"),
            new(ChatRole.Assistant, (IList<AIContent>)[new TextReasoningContent("private")]),
            new(ChatRole.Assistant, "new work"),
            new(ChatRole.User, "next")
        ];
        var restored = compactor.TryRestore(prepared, current);

        Assert.NotNull(restored);
        Assert.Equal(["retained", "changed tail", "new work", "next"], restored.PreservedTail.Select(m => m.Text));
        Assert.Contains("handoff", restored.FormattedSummary);
        Assert.DoesNotContain("draft", restored.FormattedSummary);
        Assert.Null(call.Arguments);
        Assert.Equal(1, client.Calls);
    }

    [Fact]
    public async Task RestoreRejectsChangedPrefixOrCutInsideAnAssistantResponse()
    {
        using var client = new SummaryClient(new TextContent("handoff"));
        var compactor = CreateCompactor(client);
        ChatMessage[] history =
        [
            new(ChatRole.User, "request"),
            new(ChatRole.Assistant, "answer") { MessageId = "a" },
            new(ChatRole.Assistant, "more") { MessageId = "b" }
        ];
        var prepared = await compactor.PrepareAsync(PromptRequestSnapshot.Capture(history, null), CancellationToken.None);
        Assert.NotNull(prepared);

        Assert.Null(compactor.TryRestore(prepared, history[..1]));
        Assert.Null(compactor.TryRestore(prepared, [new(ChatRole.User, "different"), .. history[1..]]));
        Assert.Null(compactor.TryRestore(prepared, [.. history[..2], new(ChatRole.Assistant, "continued") { MessageId = "a" }]));
        Assert.Null(compactor.TryRestore(prepared,
            [.. history, new(ChatRole.Tool, (IList<AIContent>)[new FunctionResultContent("orphan", "result")])]));
    }

    [Fact]
    public async Task PrepareSkipsUnsafeSplitInvalidSnapshotAndOverBudgetRequestWithoutCallingProvider()
    {
        using var client = new SummaryClient(new TextContent("handoff"));
        var compactor = CreateCompactor(client);
        var snapshot = PromptRequestSnapshot.Capture(
            [new(ChatRole.User, "request"), new(ChatRole.Assistant, "answer")], null);
        var splitCall = PromptRequestSnapshot.Capture(
        [
            new(ChatRole.User, "request"),
            new(ChatRole.Assistant, (IList<AIContent>)[new FunctionCallContent("call", "Inspect")]),
            new(ChatRole.Assistant, "next response"),
            new(ChatRole.Tool, (IList<AIContent>)[new FunctionResultContent("call", "result")])
        ], null);

        Assert.Null(await compactor.PrepareAsync(splitCall, CancellationToken.None));
        Assert.Null(await compactor.PrepareAsync(snapshot with { MessageFingerprint = "stale" }, CancellationToken.None));
        Assert.Null(await compactor.PrepareAsync(snapshot with { EstimatedInputTokens = 500_000 }, CancellationToken.None));
        Assert.Equal(0, client.Calls);
    }

    [Fact]
    public async Task PrepareDoesNotRetryOrFallBackForUnusableResponses()
    {
        var snapshot = PromptRequestSnapshot.Capture(
            [new(ChatRole.User, "request"), new(ChatRole.Assistant, "answer")], null);
        AIContent[] responses =
        [
            new FunctionCallContent("call", "Inspect"),
            new ErrorContent("prompt is too long"),
            new TextContent("<analysis>draft only</analysis>"),
            new TextContent("<summary> </summary>"),
            new TextContent(new string('x', 4_000))
        ];
        foreach (var response in responses)
        {
            using var client = new SummaryClient(response);
            var prepared = await CreateCompactor(client).PrepareAsync(snapshot, CancellationToken.None);

            Assert.Null(prepared);
            Assert.Equal(1, client.Calls);
        }
    }

    private static PartialCompactor CreateCompactor(IChatClient client) =>
        new(client, new CompactionConfig { KeepRecentMinTokens = 1, KeepRecentMinGroups = 1, SummaryMaxOutputTokens = 256 },
            new MaintenanceForkRunner(client));

    private sealed class SummaryClient(AIContent response) : IChatClient, IProviderHistoryRewritePolicy
    {
        public int Calls { get; private set; }
        public ChatMessage[] Messages { get; private set; } = [];
        public ChatOptions? Options { get; private set; }

        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Calls++;
            Messages = messages.ToArray();
            Options = options;
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, (IList<AIContent>)[response])));
        }

        public IReadOnlyList<ChatMessage> PrepareForNewPrefix(IReadOnlyList<ChatMessage> messages) =>
            messages.Where(m => !m.Contents.Any(c => c is TextReasoningContent)).ToArray();

        public object? GetService(Type serviceType, object? serviceKey = null) =>
            serviceType == typeof(IProviderHistoryRewritePolicy) ? this : null;

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public void Dispose() { }
    }
}
