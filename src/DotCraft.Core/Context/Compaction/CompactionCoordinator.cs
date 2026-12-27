using System.Text.Json;
using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal static class CompactionBackendIds
{
    public const string LocalSummary = "local_summary";
    public const string ContextHandoff = "context_handoff";
    public const string ChatGptResponsesCompact = "chatgpt_responses_compact";
}

internal enum CompactionTrigger
{
    Auto,
    Manual,
    Reactive
}

internal enum CompactionPhase
{
    PreTurn,
    MidTurn,
    PostTurn,
    Manual,
    Reactive
}

internal sealed record CompactionExecutionRequest(
    CompactionTrigger Trigger,
    CompactionPhase Phase,
    IReadOnlyList<ChatMessage> NeutralHistory,
    string ThreadId,
    long InputTokenHint,
    DateTimeOffset? LastAssistantTimestampUtc,
    PromptRequestSnapshot? PromptSnapshot = null,
    IReadOnlyList<AITool>? FallbackTools = null,
    bool CarryRequestOverhead = true,
    ChatOptions? Options = null,
    IProviderCompactionBridge? ProviderBridge = null,
    Func<long, CompactionThreshold>? ThresholdEvaluator = null,
    CompactionPreparation? Preparation = null);

internal sealed record CompactionExecutionResult(
    CompactionStatus Status,
    string BackendId,
    CompactionReplacement? Replacement,
    IReadOnlyList<ChatMessage>? RestoredContext = null);

internal abstract record CompactionReplacement
{
    internal sealed record Neutral(
        IReadOnlyList<ChatMessage> Messages) : CompactionReplacement;

    internal sealed record ProviderNative(
        string Protocol,
        IReadOnlyList<JsonElement> Items,
        int CoveredMessageCount,
        string? CoveredThroughTurnId,
        long EstimatedTokensAfter) : CompactionReplacement
    {
        internal ProviderNativeCompactionReplacement ToProviderReplacement() =>
            new(Protocol, Items.Select((item, index) => new ProviderHistoryItem($"compact-output:{index}", item)).ToArray(),
                CoveredMessageCount, CoveredThroughTurnId, EstimatedTokensAfter);
    }
}

internal interface ICompactionBackend
{
    string Id { get; }

    Task<CompactionExecutionResult> ExecuteAsync(
        CompactionExecutionRequest request,
        CancellationToken cancellationToken);
}

internal sealed class CompactionCoordinator
{
    private readonly CompactionPipeline _thresholdPipeline;
    private readonly Func<CompactionExecutionRequest, ICompactionBackend> _resolveBackend;
    private readonly Func<string, CompactionFailureTracker?> _resolveFailureTracker;

    public CompactionCoordinator(
        CompactionPipeline localPipeline,
        Func<CompactionExecutionRequest, ICompactionBackend>? resolveBackend = null,
        Func<string, CompactionFailureTracker?>? resolveFailureTracker = null)
    {
        _thresholdPipeline = localPipeline ?? throw new ArgumentNullException(nameof(localPipeline));
        var localBackend = new LocalSummaryCompactionBackend(localPipeline);
        _resolveBackend = resolveBackend ?? (_ => localBackend);
        _resolveFailureTracker = resolveFailureTracker ?? (_ => null);
    }

    internal ICompactionBackend ResolveBackend(CompactionExecutionRequest request) =>
        _resolveBackend(request) ?? throw new InvalidOperationException("The compaction backend resolver returned no backend.");

    public CompactionThreshold EvaluateThreshold(long tokens) =>
        _thresholdPipeline.EvaluateThreshold(tokens);

    public async Task<CompactionExecutionResult> ExecuteAsync(
        CompactionExecutionRequest request,
        CancellationToken cancellationToken,
        Action? onCompacting = null)
    {
        ArgumentNullException.ThrowIfNull(request);
        var backend = ResolveBackend(request);
        var failureTracker = _resolveFailureTracker(backend.Id);
        if (request.Trigger == CompactionTrigger.Manual)
            failureTracker?.Forget(request.ThreadId);
        else if (failureTracker?.IsTripped(request.ThreadId) == true)
        {
            onCompacting?.Invoke();
            return CreateCircuitBreakerResult(request, backend.Id);
        }

        try
        {
            if (request.Preparation is { } preparation)
            {
                var reuse = preparation.TryConsumeAsync(request, backend, cancellationToken);
                if (!reuse.IsCompleted)
                {
                    onCompacting?.Invoke();
                    onCompacting = null;
                }
                if (await reuse.ConfigureAwait(false) is { } prepared)
                    return prepared;
            }

            onCompacting?.Invoke();
            var result = await backend.ExecuteAsync(request, cancellationToken).ConfigureAwait(false);
            if (result.Status.Outcome == CompactionOutcome.Failed
                && !string.Equals(
                    result.Status.FailureReason,
                    "provider_compaction_empty_input",
                    StringComparison.Ordinal))
            {
                failureTracker?.RecordFailure(request.ThreadId);
            }
            return result;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            failureTracker?.RecordFailure(request.ThreadId);
            throw;
        }
    }

    public async ValueTask InstallProviderNativeAsync(
        string threadId,
        string backendId,
        IProviderCompactionBridge bridge,
        CompactionReplacement.ProviderNative replacement,
        CancellationToken cancellationToken,
        IReadOnlyList<ChatMessage> initialContext,
        IReadOnlyList<ChatMessage> previousContext,
        (string TurnId, IReadOnlyList<ChatMessage> History)? preTurnBaseline = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(threadId);
        ArgumentException.ThrowIfNullOrWhiteSpace(backendId);
        ArgumentNullException.ThrowIfNull(bridge);
        ArgumentNullException.ThrowIfNull(replacement);

        var failureTracker = _resolveFailureTracker(backendId);
        try
        {
            var install = replacement.ToProviderReplacement() with
            {
                CoveredMessageCount = replacement.CoveredMessageCount + initialContext.Count,
                InitialContext = initialContext,
                PreviousContext = previousContext
            };
            if (preTurnBaseline is { } baseline && baseline.History.Count > replacement.CoveredMessageCount)
            {
                install = install with
                {
                    PendingInput = baseline.History.Skip(replacement.CoveredMessageCount).ToArray(),
                    CoveredMessageCount = baseline.History.Count + initialContext.Count,
                    CoveredThroughTurnId = baseline.TurnId
                };
            }
            await bridge.ReplaceAsync(install, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            failureTracker?.RecordFailure(threadId);
            throw;
        }

        failureTracker?.RecordSuccess(threadId);
    }

    private CompactionExecutionResult CreateCircuitBreakerResult(
        CompactionExecutionRequest request,
        string backendId)
    {
        var tokens = (int)Math.Clamp(request.InputTokenHint, 0, int.MaxValue);
        var threshold = EvaluateThreshold(tokens);
        var status = new CompactionStatus(
            request.Trigger == CompactionTrigger.Auto
                ? CompactionOutcome.Skipped
                : CompactionOutcome.Failed,
            tokens,
            tokens,
            threshold,
            threshold,
            FailureReason: "circuit_breaker_tripped");
        return new CompactionExecutionResult(status, backendId, Replacement: null);
    }
}
