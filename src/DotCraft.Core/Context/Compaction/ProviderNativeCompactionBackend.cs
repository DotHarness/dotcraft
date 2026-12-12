using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Core.Telemetry;

namespace DotCraft.Context.Compaction;

internal sealed class ProviderNativeCompactionBackend(
    string id,
    IProviderNativeCompactor compactor,
    Func<long, CompactionThreshold> evaluateThreshold,
    EffectiveModelRuntime runtime,
    AppConfig config,
    int? requestTokenLimit = null,
    ModelRequestEvents? events = null) : ICompactionBackend
{
    public string Id { get; } = string.IsNullOrWhiteSpace(id)
        ? throw new ArgumentException("A compaction backend id is required.", nameof(id))
        : id;

    public async Task<CompactionExecutionResult> ExecuteAsync(
        CompactionExecutionRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var bridge = request.ProviderBridge
            ?? throw new InvalidOperationException(
                "provider_compaction_unavailable: Active provider history does not support native compaction.");
        var input = await bridge.CaptureInputAsync(
                ToProviderPhase(request.Phase),
                request.NeutralHistory,
                request.Options,
                cancellationToken)
            .ConfigureAwait(false);
        var evaluate = request.ThresholdEvaluator ?? evaluateThreshold;
        var before = evaluate(request.InputTokenHint);
        if (input.Items.Count == 0)
        {
            var skipped = new CompactionStatus(
                request.Trigger == CompactionTrigger.Auto && before.AboveBlocking
                    ? CompactionOutcome.Failed
                    : CompactionOutcome.Skipped,
                ToInt(request.InputTokenHint),
                ToInt(request.InputTokenHint),
                before,
                before,
                FailureReason: "provider_compaction_empty_input");
            return new CompactionExecutionResult(skipped, Id, Replacement: null);
        }

        var sink = events?.EnabledSink;
        var call = sink is not null || ModelCallTelemetry.Enabled
            ? new ModelCallTelemetry(runtime, request.Options, ProviderRequestKind.Compaction,
                streaming: true, sink, request.ThreadId)
            : null;
        if (sink is not null)
            events!.ObservePrompt(sink, call!.EventContext, request.NeutralHistory, request.Options);
        ProviderNativeCompactionReplacement replacement;
        try
        {
            using var pipelineScope = ProviderPipelineOptionsScope.Current == null
                ? ProviderPipelineOptionsScope.Push(new ProviderPipelineOptions(runtime, null, null, false, "standard", false, null))
                : null;
            replacement = await compactor.CompactAsync(
                    input with { RequestTokenLimit = requestTokenLimit },
                    request.NeutralHistory,
                    request.Options,
                    cancellationToken)
                .ConfigureAwait(false);
            call?.Observe(replacement);
        }
        catch (Exception error)
        {
            call?.ObserveFailure(error);
            throw;
        }
        finally
        {
            call?.Stop(config);
        }
        var after = evaluate(replacement.EstimatedTokensAfter);
        var status = new CompactionStatus(
            CompactionOutcome.Partial,
            ToInt(request.InputTokenHint),
            ToInt(replacement.EstimatedTokensAfter),
            before,
            after);
        return new CompactionExecutionResult(
            status,
            Id,
            new CompactionReplacement.ProviderNative(
                replacement.Protocol,
                replacement.Items.Select(static item => item.Payload).ToArray(),
                replacement.CoveredMessageCount,
                replacement.CoveredThroughTurnId,
                replacement.EstimatedTokensAfter));
    }

    private static ProviderCompactionPhase ToProviderPhase(CompactionPhase phase) => phase switch
    {
        CompactionPhase.PreTurn => ProviderCompactionPhase.PreTurn,
        CompactionPhase.MidTurn => ProviderCompactionPhase.MidTurn,
        CompactionPhase.PostTurn => ProviderCompactionPhase.PostTurn,
        CompactionPhase.Manual => ProviderCompactionPhase.Manual,
        CompactionPhase.Reactive => ProviderCompactionPhase.Reactive,
        _ => throw new ArgumentOutOfRangeException(nameof(phase), phase, null)
    };

    private static int ToInt(long value) => (int)Math.Clamp(value, 0, int.MaxValue);
}
