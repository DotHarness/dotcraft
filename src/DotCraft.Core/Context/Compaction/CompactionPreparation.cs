using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal sealed class CompactionPreparation(
    CompactionPrecomputer owner,
    CompactionPipeline pipeline,
    EffectiveModelRuntime model,
    Func<CompactionCoordinator> coordinator,
    Func<bool> eligible,
    string? providerId,
    string? mode)
{
    private PromptRequestSnapshot? _snapshot;
    private Lazy<ProviderNativeCompactionInput?>? _native;
    private ChatOptions? _options;
    private long _estimate;

    internal void Observe(PromptRequestSnapshot snapshot, long tokens, ChatOptions? options)
    {
        _snapshot = snapshot;
        _native = null;
        _estimate = tokens;
        _options = options;
    }

    internal void CaptureNative()
    {
        if (_snapshot is null || owner.Pending is not null)
            return;
        try
        {
            if (model.IsChatGptOAuth && eligible() &&
                ProviderRequestContextScope.Current?.Compaction is IProviderPrecomputeBridge bridge)
                _native = bridge.CapturePrecomputeInput();
        }
        catch (Exception) { owner.Log("capture_failed"); }
    }

    internal void SamplingSucceeded(ChatResponse response, UsageContent? contextUsage)
    {
        try
        {
            if (owner.Pending is not null || _snapshot is not { ThreadId: { } threadId } snapshot ||
                ProviderRequestContextScope.Current is not { } context ||
                !eligible())
                return;

            var usage = TokenUsageExtractor.FromResponse(response);
            var tokens = contextUsage is not null
                ? ProviderContextUsage.TryGet(contextUsage)?.InputTokens ?? _estimate
                : usage.InputTokens > 0 ? usage.InputTokens : _estimate;
            if (!pipeline.ShouldPrecompute(tokens))
                return;

            var request = new CompactionExecutionRequest(CompactionTrigger.Auto, CompactionPhase.MidTurn,
                snapshot.Messages, threadId, tokens, null, snapshot, Options: _options?.Clone());
            var backend = coordinator().ResolveBackend(request);
            var key = Key(context.CurrentIdentity, snapshot.RequestFingerprint, backend.Id);
            if (backend is ProviderNativeCompactionBackend native)
            {
                if (pipeline.GetBackendFailureTracker(backend.Id).IsTripped(threadId) ||
                    _native?.Value is not { PrecomputeBoundary: not null } input)
                    return;
                owner.Start(key, context.CurrentIdentity, context.Diagnostics,
                    ct => native.PrepareAsync(request, input, ct));
            }
            else if (backend is LocalSummaryCompactionBackend && pipeline.CanPrepareLocal(threadId) &&
                     (response.Usage?.CachedInputTokenCount != 0 || usage.CacheWriteInputTokens > 0))
            {
                owner.Start(key, context.CurrentIdentity, context.Diagnostics,
                    ct => pipeline.PrepareLocalAsync(snapshot, ct));
            }
        }
        catch (Exception) { owner.Log("start_failed"); }
        finally
        {
            _native = null;
            _snapshot = null;
            _options = null;
        }
    }

    internal async Task<CompactionExecutionResult?> TryConsumeAsync(
        CompactionExecutionRequest request, ICompactionBackend backend, CancellationToken cancellationToken)
    {
        try
        {
            if (ProviderRequestContextScope.Current is not { } context || !eligible() ||
                backend is LocalSummaryCompactionBackend && !pipeline.CanReuseLocal(request))
                return null;

            var fingerprint = request.PromptSnapshot?.RequestFingerprint ??
                PromptRequestSnapshot.Capture([], request.Options, providerId, mode).RequestFingerprint;
            var key = Key(context.CurrentIdentity, fingerprint, backend.Id);
            var prepared = await owner.GetAsync(key, cancellationToken).ConfigureAwait(false);
            if (prepared is null || !eligible())
                return null;
            cancellationToken.ThrowIfCancellationRequested();

            var result = backend switch
            {
                LocalSummaryCompactionBackend when prepared.Summary is { } summary =>
                    pipeline.RestoreLocal(request, summary),
                ProviderNativeCompactionBackend native when prepared.Native is { } compact &&
                    prepared.NativeBoundary is { } boundary =>
                    await native.TryRestoreAsync(request, boundary, compact, cancellationToken).ConfigureAwait(false),
                _ => null
            };
            var restoredContext = MessageTokenEstimator.Estimate(
                request.NeutralHistory.Where(CompactionHistoryPreparation.IsContext).ToArray());
            if (result is null || pipeline.EvaluateThreshold((long)result.Status.EstimatedTokensAfter + restoredContext).AboveAuto ||
                result.Status.EstimatedTokensAfter >= result.Status.EstimatedTokensBefore)
            {
                owner.Invalidate(result is null ? "invalid_prefix" : "over_budget");
                return null;
            }

            if (backend is LocalSummaryCompactionBackend)
                pipeline.Failures.RecordSuccess(request.ThreadId);
            owner.Consumed(backend.Id, Math.Max(0, request.NeutralHistory.Count - prepared.MessageCount));
            return result;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception)
        {
            owner.Invalidate("restore_failed");
            return null;
        }
    }

    private string Key(ProviderConversationIdentity identity, string? shape, string backend) =>
        PromptRequestFingerprints.ComputeTextFingerprint(JsonSerializer.Serialize(new
        {
            Version = 1, identity.CurrentThreadId, identity.ContextWindowId, backend, shape, mode,
            model.ProviderId, model.Model, model.Protocol, model.EndPoint, model.AuthMethod,
            model.AccountId, model.UseResponsesLite, model.SupportsFreeformTools, model.BackendGeneration,
            pipeline.PrecomputeSettings
        }));
}
