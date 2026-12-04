using DotCraft.Context;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Context.Compaction;

public sealed class ContextUsageTokenCounterTests
{
    [Fact]
    public void EstimateFromAnchor_AddsOnlyMessagesAfterABoundaryValidatedByPrefixAndRequest()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "first assistant"),
            new(ChatRole.User, new string('u', 400))
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 190_000,
            MessageCount: 2);

        var tokens = ContextUsageTokenCounter.EstimateFromAnchor(anchor, messages);

        Assert.NotNull(tokens);
        Assert.True(tokens > 190_000);
        Assert.Equal(
            190_000 + MessageTokenEstimator.EstimateDelta([messages[2]]),
            tokens);

        var prefixed = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "first assistant"),
            new(ChatRole.User, "delta")
        };
        var prefixAnchor = new ContextUsageAnchor(
            Tokens: 190_000,
            MessageCount: 2,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(prefixed, 2));

        Assert.NotNull(ContextUsageTokenCounter.EstimateFromAnchor(prefixAnchor, prefixed));

        prefixed[0] = new ChatMessage(ChatRole.User, "changed first user");
        Assert.Null(ContextUsageTokenCounter.EstimateFromAnchor(prefixAnchor, prefixed));
        Assert.Null(ContextUsageTokenCounter.EstimateFromAnchor(
            new ContextUsageAnchor(Tokens: 190_000, MessageCount: 2),
            [new ChatMessage(ChatRole.User, "short")]));

        var requested = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "first assistant")
        };
        var requestAnchor = new ContextUsageAnchor(
            Tokens: 190_000,
            MessageCount: 2,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(requested, 2),
            RequestFingerprint: "request-a");

        Assert.NotNull(ContextUsageTokenCounter.EstimateFromAnchor(
            requestAnchor,
            requested,
            requestFingerprint: "request-a",
            requireRequestFingerprint: true));
        Assert.Null(ContextUsageTokenCounter.EstimateFromAnchor(
            requestAnchor,
            requested,
            requestFingerprint: "request-b",
            requireRequestFingerprint: true));
        Assert.Null(ContextUsageTokenCounter.EstimateFromAnchor(
            requestAnchor with { RequestFingerprint = null },
            requested,
            requestFingerprint: "request-a",
            requireRequestFingerprint: true));
    }

    [Fact]
    public void ContextTokenUsageEstimator_UsesPersistedAnchorBeforeRawPersistedTokens()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "first assistant"),
            new(ChatRole.User, new string('d', 400))
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 10_000,
            MessageCount: 2,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(messages, 2),
            RequestFingerprint: "request-a");

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: anchor,
            latestContextTokens: 0,
            persistedDisplayTokens: 190_000,
            requestFingerprint: "request-a");

        Assert.Equal("persisted_anchor", estimate.Source);
        Assert.Equal(10_000 + MessageTokenEstimator.EstimateDelta([messages[2]]), estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
    }

    [Fact]
    public void ContextTokenUsageEstimator_AutoCompactsFromReplacementHistoryEstimate()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, new string('u', 240_000)),
            new(ChatRole.Assistant, new string('a', 240_000))
        };
        var rough = MessageTokenEstimator.Estimate(messages);
        Assert.True(rough > 103_000);

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: 103_000,
            requestFingerprint: "request-a",
            persistedDisplaySource: "history_estimate",
            persistedDisplayIsEstimate: true);

        Assert.Equal("history_estimate", estimate.Source);
        Assert.Equal(rough, estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
        Assert.True(estimate.IsEstimate);

        List<ChatMessage> shortMessages = [new(ChatRole.User, "short")];
        var shortRough = MessageTokenEstimator.Estimate(shortMessages);
        var higher = ContextTokenUsageEstimator.Estimate(
            shortMessages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: shortRough + 1_000,
            requestFingerprint: "request-a",
            persistedDisplaySource: "history_estimate",
            persistedDisplayIsEstimate: true);

        Assert.Equal("history_estimate", higher.Source);
        Assert.Equal(shortRough + 1_000, higher.Tokens);
        Assert.True(higher.EligibleForAutoCompact);
    }

    [Fact]
    public void ContextTokenUsageEstimator_DoesNotApplyNativeEstimateToNeutralHistory()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "short")
        };
        var rough = MessageTokenEstimator.Estimate(messages);

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: rough + 10_000,
            persistedDisplaySource: "provider_compacted_estimate",
            persistedDisplayIsEstimate: true);

        Assert.Equal("estimate", estimate.Source);
        Assert.Equal(rough, estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
    }

    [Fact]
    public void ContextTokenUsageEstimator_UsesValidAnchorBeforeHistoryEstimate()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, new string('u', 240_000)),
            new(ChatRole.Assistant, new string('a', 240_000))
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 103_000,
            MessageCount: 1,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(messages, 1),
            RequestFingerprint: "request-a");

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: anchor,
            persistedAnchor: null,
            latestContextTokens: 104_000,
            persistedDisplayTokens: 0,
            requestFingerprint: "request-a");

        Assert.Equal("memory_anchor", estimate.Source);
        Assert.Equal(
            Math.Max(104_000, 103_000 + MessageTokenEstimator.EstimateDelta(messages, 1, 1)),
            estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
        Assert.True(estimate.IsEstimate);
    }

    [Fact]
    public void ContextTokenUsageEstimator_FallsBackToMaxOfProviderAndRoughEstimate_AndKeepsAutoCompactEligible()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "short"),
            new(ChatRole.User, [new DataContent(new byte[] { 1, 2, 3, 4 }, "image/png")])
        };
        var rough = MessageTokenEstimator.Estimate(messages);
        Assert.True(rough >= 2_000);

        var providerHigher = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: rough + 1_000,
            persistedDisplayTokens: 0,
            requestFingerprint: "request-a");
        var roughHigher = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: Math.Max(1, rough - 500),
            persistedDisplayTokens: 0,
            requestFingerprint: "request-a");
        var persistedEstimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: rough + 2_000,
            requestFingerprint: "request-a");

        Assert.Equal("unverified_provider_context", providerHigher.Source);
        Assert.Equal(rough + 1_000, providerHigher.Tokens);
        Assert.True(providerHigher.EligibleForAutoCompact);
        Assert.False(providerHigher.IsEstimate);

        Assert.Equal("unverified_provider_context", roughHigher.Source);
        Assert.Equal(rough, roughHigher.Tokens);
        Assert.True(roughHigher.EligibleForAutoCompact);
        Assert.True(roughHigher.IsEstimate);

        Assert.Equal("estimate", persistedEstimate.Source);
        Assert.Equal(rough, persistedEstimate.Tokens);
        Assert.True(persistedEstimate.EligibleForAutoCompact);
    }

    [Fact]
    public void EstimateFromAnchor_AllowsBaseInstructionsDrift_WhenContextUsageFingerprintMatches()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "first assistant"),
            new(ChatRole.User, new string('d', 400))
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 103_000,
            MessageCount: 2,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(messages, 2),
            RequestFingerprint: "request-before-memory",
            ContextUsageFingerprint: "context-shape",
            BaseInstructionsTokenEstimate: 1_000);

        var estimate = ContextUsageTokenCounter.EstimateFromAnchorDetailed(
            anchor,
            messages,
            requestFingerprint: "request-after-memory",
            requireRequestFingerprint: true,
            contextUsageFingerprint: "context-shape",
            baseInstructionsTokenEstimate: 1_125);

        Assert.NotNull(estimate);
        Assert.True(estimate!.UsedBaseInstructionsAdjustment);
        Assert.Equal(
            103_000 + 125 + MessageTokenEstimator.EstimateDelta([messages[2]]),
            estimate.Tokens);
        Assert.Null(ContextUsageTokenCounter.EstimateFromAnchorDetailed(
            anchor,
            messages,
            requestFingerprint: "request-after-memory",
            requireRequestFingerprint: true,
            contextUsageFingerprint: "context-new",
            baseInstructionsTokenEstimate: 1_125));
    }

    [Theory]
    [InlineData("agent", "plan")]
    [InlineData("plan", "agent")]
    public void ContextTokenUsageEstimator_ModeSwitchPreservesUsageAndCountsOnlyUncoveredTail(string previousMode, string mode)
    {
        const long providerTokens = 537_448;
        var history = new List<ChatMessage> { new(ChatRole.User, "existing history") };
        var options = new ChatOptions { ModelId = "gpt-test", Instructions = "stable instructions" };
        var previous = PromptRequestSnapshot.Capture(history, options, "openai", previousMode);
        var anchor = new ContextUsageAnchor(
            providerTokens,
            history.Count,
            previous.MessageFingerprint,
            previous.RequestFingerprint,
            previous.ContextUsageFingerprint,
            previous.BaseInstructionsTokenEstimate);
        history.Add(new ChatMessage(new ChatRole("developer"), $"Current mode: {mode}"));
        history.Add(new ChatMessage(ChatRole.User, "continue"));
        var current = PromptRequestSnapshot.Capture(history, options, "openai", mode);

        var estimate = ContextTokenUsageEstimator.Estimate(
            history,
            memoryAnchor: anchor,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: providerTokens,
            requestFingerprint: current.RequestFingerprint,
            contextUsageFingerprint: current.ContextUsageFingerprint,
            baseInstructionsTokenEstimate: current.BaseInstructionsTokenEstimate,
            persistedDisplaySource: "provider_context");

        Assert.Equal(providerTokens + MessageTokenEstimator.EstimateDelta(history, 1, 2), estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
    }

    [Fact]
    public void ContextTokenUsageEstimator_AdjustsLatestProviderContext_WhenBaseInstructionsShrink()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, "first user"),
            new(ChatRole.Assistant, "reply")
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 103_000,
            MessageCount: 1,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(messages, 1),
            RequestFingerprint: "request-before-memory",
            ContextUsageFingerprint: "context-shape",
            BaseInstructionsTokenEstimate: 1_000);

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: anchor,
            persistedAnchor: null,
            latestContextTokens: 105_000,
            persistedDisplayTokens: 0,
            requestFingerprint: "request-after-memory",
            contextUsageFingerprint: "context-shape",
            baseInstructionsTokenEstimate: 500);

        var expectedAnchored = 103_000
            + MessageTokenEstimator.EstimateDelta(messages, 1, 1)
            - 500;
        Assert.Equal("prefix_adjusted_anchor", estimate.Source);
        Assert.Equal(Math.Max(expectedAnchored, 104_500), estimate.Tokens);
        Assert.True(estimate.Tokens < 105_000);
        Assert.True(estimate.EligibleForAutoCompact);
    }

    [Fact]
    public void ContextTokenUsageEstimator_UsesMaxOfPersistedProviderAndRoughEstimate_WhenLegacyAnchorCannotBeVerified()
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.User, new string('u', 240_000)),
            new(ChatRole.Assistant, new string('a', 240_000))
        };
        var anchor = new ContextUsageAnchor(
            Tokens: 103_000,
            MessageCount: 2,
            PrefixFingerprint: MessageTokenEstimator.ComputePrefixFingerprint(messages, 2),
            RequestFingerprint: "request-before-memory");
        var rough = MessageTokenEstimator.Estimate(messages);
        Assert.True(rough > 103_000);

        var estimate = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: anchor,
            latestContextTokens: 0,
            persistedDisplayTokens: 103_000,
            requestFingerprint: "request-after-memory",
            contextUsageFingerprint: "context-shape",
            baseInstructionsTokenEstimate: 1_125,
            persistedDisplaySource: "provider_context",
            persistedDisplayIsEstimate: false);

        Assert.Equal("persisted_provider_context", estimate.Source);
        Assert.Equal(rough, estimate.Tokens);
        Assert.True(estimate.EligibleForAutoCompact);
        Assert.True(estimate.IsEstimate);

        var lineageFallback = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: anchor,
            persistedAnchor: null,
            latestContextTokens: 0,
            persistedDisplayTokens: 0,
            requestFingerprint: "request-after-memory",
            contextUsageFingerprint: "context-shape",
            baseInstructionsTokenEstimate: 1_125);

        Assert.Equal("estimate_unverified_provider_lineage", lineageFallback.Source);
        Assert.Equal(rough, lineageFallback.Tokens);
        Assert.True(lineageFallback.EligibleForAutoCompact);
        Assert.True(lineageFallback.IsEstimate);

        var awaitingRequest = ContextTokenUsageEstimator.Estimate(
            messages,
            memoryAnchor: null,
            persistedAnchor: anchor,
            latestContextTokens: 0,
            persistedDisplayTokens: 103_000,
            requestFingerprint: null,
            persistedDisplaySource: "provider_context",
            persistedDisplayIsEstimate: false);

        Assert.Equal("persisted_provider_context", awaitingRequest.Source);
        Assert.Equal(103_000, awaitingRequest.Tokens);
        Assert.False(awaitingRequest.EligibleForAutoCompact);
        Assert.True(awaitingRequest.PreserveMeasuredDisplay);
    }
}
