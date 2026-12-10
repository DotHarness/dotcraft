using System.Text.Json;
using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal static class CompactionBackendIds
{
    public const string LocalSummary = "local_summary";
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
    Func<long, CompactionThreshold>? ThresholdEvaluator = null);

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
        long EstimatedTokensAfter) : CompactionReplacement;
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

    public CompactionThreshold EvaluateThreshold(long tokens) =>
        _thresholdPipeline.EvaluateThreshold(tokens);

    public async Task<CompactionExecutionResult> ExecuteAsync(
        CompactionExecutionRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var backend = _resolveBackend(request)
            ?? throw new InvalidOperationException("The compaction backend resolver returned no backend.");
        var failureTracker = _resolveFailureTracker(backend.Id);
        if (request.Trigger == CompactionTrigger.Manual)
            failureTracker?.Forget(request.ThreadId);
        else if (failureTracker?.IsTripped(request.ThreadId) == true)
            return CreateCircuitBreakerResult(request, backend.Id);

        try
        {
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
        IReadOnlyList<ChatMessage> previousContext)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(threadId);
        ArgumentException.ThrowIfNullOrWhiteSpace(backendId);
        ArgumentNullException.ThrowIfNull(bridge);
        ArgumentNullException.ThrowIfNull(replacement);

        var failureTracker = _resolveFailureTracker(backendId);
        try
        {
            var items = replacement.Items
                .Select((item, index) => new ProviderHistoryItem($"compact-output:{index}", item))
                .ToArray();
            await bridge.ReplaceAsync(
                    new ProviderNativeCompactionReplacement(
                        replacement.Protocol,
                        items,
                        replacement.CoveredMessageCount + initialContext.Count,
                        replacement.CoveredThroughTurnId,
                        replacement.EstimatedTokensAfter)
                    {
                        InitialContext = initialContext,
                        PreviousContext = previousContext
                    },
                    cancellationToken)
                .ConfigureAwait(false);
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
