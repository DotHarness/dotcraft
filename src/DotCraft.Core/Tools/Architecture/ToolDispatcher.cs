using System.Diagnostics;
using System.Text.Json.Nodes;
using DotCraft.Contributions;
using DotCraft.Core.Telemetry;
using DotCraft.Plugins;
using Microsoft.Extensions.Logging;

namespace DotCraft.Tools;

/// <summary>Common reusable binding lease implementations.</summary>
public static class ToolBindingLeases
{
    /// <summary>Gets a lease that is always available.</summary>
    public static IToolBindingLease AlwaysAvailable { get; } = new AlwaysAvailableLease();

    private sealed class AlwaysAvailableLease : IToolBindingLease
    {
        public ValueTask<ToolBindingLeaseResult> CheckAsync(
            ToolInvocationContext context,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(ToolBindingLeaseResult.Available);
    }
}

/// <summary>
/// Common dispatcher implementing lookup, authority, schema, policy, hook, approval,
/// lifecycle, runtime, audience-normalization, and terminal-hook pipeline.
/// </summary>
/// <remarks>The dispatcher is built before the registry is populated, so it never captures a stage list: each dispatch resolves the policy, approval, recorder, and normalizer chains through <see cref="ToolDispatchStageChains"/>, falling back to the stages passed here. Binding lease, authority, and the hook runner stay hardwired.</remarks>
/// <param name="contributions">The registry view supplying dispatch-stage chains, or <see langword="null"/> to always use the stages passed here.</param>
public sealed partial class ToolDispatcher(
    IToolAuthorityEvaluator? authorityEvaluator = null,
    IToolPolicyEvaluator? policyEvaluator = null,
    IToolDispatchHookRunner? hookRunner = null,
    IToolApprovalEvaluator? approvalEvaluator = null,
    IToolInvocationRecorder? recorder = null,
    IToolResultNormalizer? resultNormalizer = null,
    IContributionView? contributions = null,
    ILogger? logger = null,
    ITelemetryEventSink? telemetrySink = null) : IToolDispatcher
{
    private readonly IToolAuthorityEvaluator _authorityEvaluator =
        authorityEvaluator ?? new AllowAllToolAuthorityEvaluator();
    private readonly IToolPolicyEvaluator _fallbackPolicyEvaluator =
        policyEvaluator ?? new AllowAllToolPolicyEvaluator();
    private readonly IToolDispatchHookRunner _hookRunner = hookRunner ?? new NoopToolDispatchHookRunner();
    private readonly IToolApprovalEvaluator _fallbackApprovalEvaluator =
        approvalEvaluator ?? new PolicyHintApprovalEvaluator();
    private readonly IToolInvocationRecorder _fallbackRecorder = recorder ?? new NoopToolInvocationRecorder();
    private readonly IToolResultNormalizer _fallbackResultNormalizer =
        resultNormalizer ?? new DefaultToolResultNormalizer();

    private IToolPolicyEvaluator ResolvePolicyEvaluator(string? threadId) =>
        ToolDispatchStageChains.Policy(
            contributions?.Resolve<IToolPolicyEvaluator>(threadId),
            _fallbackPolicyEvaluator);

    private IToolApprovalEvaluator ResolveApprovalEvaluator(string? threadId) =>
        ToolDispatchStageChains.Approval(
            contributions?.Resolve<IToolApprovalEvaluator>(threadId),
            _fallbackApprovalEvaluator);

    private IToolInvocationRecorder ResolveRecorder(string? threadId) =>
        ToolDispatchStageChains.Recorder(
            contributions?.Resolve<IToolInvocationRecorder>(threadId),
            _fallbackRecorder,
            logger);

    private IToolResultNormalizer ResolveResultNormalizer(string? threadId) =>
        ToolDispatchStageChains.Normalizer(
            contributions?.Resolve<IToolResultNormalizer>(threadId),
            _fallbackResultNormalizer);

    /// <inheritdoc />
    public ValueTask<ToolExecutionResult> DispatchProviderFlatCallAsync(
        EffectiveToolSnapshot snapshot,
        string providerFlatName,
        JsonObject arguments,
        ToolInvocationRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        ArgumentNullException.ThrowIfNull(arguments);
        ArgumentNullException.ThrowIfNull(request);
        if (string.IsNullOrWhiteSpace(providerFlatName))
            throw new ArgumentException("A provider flat name is required.", nameof(providerFlatName));

        if (!snapshot.TryResolveProviderFlatName(providerFlatName, out var toolName))
        {
            return ValueTask.FromResult(ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.NotFound,
                $"No tool is registered for provider flat name '{providerFlatName}'.")));
        }

        return DispatchAsync(snapshot, toolName, arguments, request, cancellationToken);
    }

    /// <inheritdoc />
    public async ValueTask<ToolExecutionResult> DispatchAsync(
        EffectiveToolSnapshot snapshot,
        ToolName toolName,
        JsonObject arguments,
        ToolInvocationRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        ArgumentNullException.ThrowIfNull(arguments);
        ArgumentNullException.ThrowIfNull(request);

        if (!snapshot.Registrations.TryGetValue(toolName, out var registration))
        {
            return ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.NotFound,
                $"Tool '{toolName}' is not registered in snapshot {snapshot.Revision}."));
        }

        var eventSink = RuntimeTelemetry.EventSink;
        if (eventSink is not null)
            RuntimeTelemetry.CountToolCall();
        else if (telemetrySink is { IsEnabled: true })
            eventSink = telemetrySink;

        if (eventSink is null && !RuntimeTelemetry.Activities.HasListeners() && !ToolCallCount.Enabled && !ToolCallDuration.Enabled)
            return await DispatchRegisteredAsync(snapshot, registration, arguments, request, cancellationToken).ConfigureAwait(false);

        return await DispatchObservedAsync(snapshot, registration, arguments, request, eventSink, cancellationToken).ConfigureAwait(false);
    }

    private async ValueTask<ToolExecutionResult> DispatchRegisteredAsync(
        EffectiveToolSnapshot snapshot,
        ToolRegistration registration,
        JsonObject arguments,
        ToolInvocationRequest request,
        CancellationToken cancellationToken,
        ITelemetryEventSink? eventSink = null)
    {
        var toolName = registration.Definition.Name;
        var invocationContext = new ToolInvocationContext(
            request.ThreadId,
            request.TurnId,
            request.CallId,
            request.Audience,
            toolName,
            registration.Definition.Id,
            registration.Binding.Id,
            snapshot.Revision,
            DateTimeOffset.UtcNow,
            request.Origin,
            request.WorkspacePath,
            TurnServices: request.TurnServices,
            IsSubagent: request.IsSubagent,
            ParentThreadId: request.ParentThreadId);

        // Resolved once per dispatch so a concurrent mutation cannot split the started and terminal projections across different recorders.
        var recorder = ResolveRecorder(request.ThreadId);
        await recorder.RecordStartedAsync(
                invocationContext,
                registration,
                arguments,
                CancellationToken.None)
            .ConfigureAwait(false);

        if (request.Audience == ToolInvocationAudience.None
            || (registration.InvocationAudiences & request.Audience) != request.Audience)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.Unauthorized,
                $"Tool '{toolName}' is not authorized for the requested invocation audience."))).ConfigureAwait(false);
        }

        if (request.Audience.HasFlag(ToolInvocationAudience.Model)
            && registration.Exposure == ToolExposure.Hidden)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.Unauthorized,
                $"Tool '{toolName}' is hidden from model invocation."))).ConfigureAwait(false);
        }

        if (registration.Binding.Runtime is RemoteRoutableToolRuntime preparation)
        {
            try
            {
                invocationContext = preparation.Prepare(invocationContext, arguments);
            }
            catch (RemoteToolHostException ex)
            {
                return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder,
                    ToolExecutionResult.Failed(new ToolError(ex.Code, ex.Message))).ConfigureAwait(false);
            }
        }

        if (registration.Binding.Availability != ToolBindingAvailability.Available)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.Unavailable,
                $"Tool '{toolName}' has no available runtime binding."))).ConfigureAwait(false);
        }

        ToolBindingLeaseResult lease;
        try
        {
            lease = registration.Binding.Runtime is RemoteRoutableToolRuntime routed
                ? await routed.CheckBindingAsync(invocationContext, registration.Binding.Lease, cancellationToken).ConfigureAwait(false)
                : await registration.Binding.Lease.CheckAsync(invocationContext, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, Cancelled(toolName)).ConfigureAwait(false);
        }

        if (!lease.IsAvailable)
        {
            return await CompleteWithoutRuntimeAsync(
                invocationContext,
                registration,
                recorder,
                ToolExecutionResult.Failed(
                    lease.Error ?? new ToolError(ToolErrorCodes.Unavailable, $"Tool '{toolName}' is unavailable.")))
                .ConfigureAwait(false);
        }

        ToolDispatchDecision decision;
        try
        {
            decision = await _authorityEvaluator
                .CheckAsync(invocationContext, registration, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, Cancelled(toolName)).ConfigureAwait(false);
        }

        if (!decision.Allowed)
            return await CompleteWithoutRuntimeAsync(
                invocationContext,
                registration,
                recorder,
                Denied(decision, ToolErrorCodes.Unauthorized, $"Tool '{toolName}' authority was denied."))
                .ConfigureAwait(false);

        if (registration.Definition.Id.Kind != ToolSourceKind.Mcp)
        {
            JsonObject inputSchema;
            try
            {
                inputSchema = JsonNode.Parse(registration.Definition.InputSchema.GetRawText())?.AsObject()
                              ?? throw new InvalidOperationException("Input schema was empty.");
            }
            catch (Exception ex)
            {
                return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, ToolExecutionResult.Failed(new ToolError(
                    ToolErrorCodes.InputInvalid,
                    $"Tool '{toolName}' has an invalid input schema: {ex.Message}"))).ConfigureAwait(false);
            }

            if (!PluginFunctionSchemaValidator.TryValidateArguments(inputSchema, arguments, out var validationError))
            {
                return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, ToolExecutionResult.Failed(new ToolError(
                    ToolErrorCodes.InputInvalid,
                    $"Tool '{toolName}' arguments are invalid: {validationError}"))).ConfigureAwait(false);
            }
        }

        using var invocationScope = ToolInvocationScope.Enter(invocationContext, eventSink);
        try
        {
            decision = await ResolvePolicyEvaluator(request.ThreadId)
                .EvaluateAsync(invocationContext, registration, arguments, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, Cancelled(toolName)).ConfigureAwait(false);
        }

        if (!decision.Allowed)
            return await CompleteWithoutRuntimeAsync(
                invocationContext,
                registration,
                recorder,
                Denied(decision, ToolErrorCodes.Unauthorized, $"Tool '{toolName}' was denied by policy."))
                .ConfigureAwait(false);

        try
        {
            decision = await _hookRunner
                .RunPreToolUseAsync(invocationContext, registration, arguments, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, Cancelled(toolName)).ConfigureAwait(false);
        }

        if (!decision.Allowed)
            return await CompleteWithoutRuntimeAsync(
                invocationContext,
                registration,
                recorder,
                Denied(decision, ToolErrorCodes.Unauthorized, $"Tool '{toolName}' was denied by PreToolUse."))
                .ConfigureAwait(false);

        try
        {
            decision = await ResolveApprovalEvaluator(request.ThreadId)
                .RequestAsync(invocationContext, registration, arguments, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return await CompleteWithoutRuntimeAsync(invocationContext, registration, recorder, Cancelled(toolName)).ConfigureAwait(false);
        }

        if (!decision.Allowed)
            return await CompleteWithoutRuntimeAsync(
                invocationContext,
                registration,
                recorder,
                Denied(decision, ToolErrorCodes.ApprovalRejected, $"Tool '{toolName}' approval was rejected."))
                .ConfigureAwait(false);

        ToolExecutionResult result;
        var stopwatch = Stopwatch.StartNew();
        using var timeoutCts = registration.Binding.Timeout is { } timeout
            ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken)
            : null;
        if (registration.Binding.Timeout is { } configuredTimeout)
            timeoutCts!.CancelAfter(configuredTimeout);
        var runtimeToken = timeoutCts?.Token ?? cancellationToken;
        using var diagnostics = ToolInvocationDiagnostics.Enter(invocationContext, logger);
        try
        {
            result = await registration.Binding.Runtime
                .InvokeAsync(invocationContext, arguments, runtimeToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            result = Cancelled(toolName);
        }
        catch (OperationCanceledException) when (timeoutCts?.IsCancellationRequested == true)
        {
            result = ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.Timeout,
                $"Tool '{toolName}' exceeded its execution timeout."));
        }
        catch (TimeoutException ex)
        {
            result = ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.Timeout,
                $"Tool '{toolName}' timed out: {ex.Message}"));
        }
        catch (Exception ex)
        {
            result = ToolExecutionResult.Failed(ToolFailure.FromException(ex, $"Tool '{toolName}'"));
        }

        if (result is null)
        {
            result = ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.ResultInvalid,
                $"Tool '{toolName}' returned no result contract."));
        }

        try
        {
            result = await ResolveResultNormalizer(request.ThreadId)
                .NormalizeAsync(invocationContext, registration, result, CancellationToken.None)
                .ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            result = ToolExecutionResult.Failed(new ToolError(
                ToolErrorCodes.ResultInvalid,
                $"Tool '{toolName}' result normalization failed: {ex.Message}"));
        }

        stopwatch.Stop();
        try
        {
            await recorder.RecordTerminalAsync(
                    invocationContext,
                    registration,
                    result,
                    stopwatch.Elapsed,
                    CancellationToken.None)
                .ConfigureAwait(false);
        }
        finally
        {
            await _hookRunner.RunTerminalAsync(
                    invocationContext,
                    registration,
                    result,
                    CancellationToken.None)
                .ConfigureAwait(false);
        }

        return result;
    }

    private static ToolExecutionResult Cancelled(ToolName toolName) =>
        ToolExecutionResult.Failed(new ToolError(
            ToolErrorCodes.Cancelled,
            $"Tool '{toolName}' was cancelled by the caller."));

    private static ToolExecutionResult Denied(
        ToolDispatchDecision decision,
        string fallbackCode,
        string fallbackMessage) =>
        ToolExecutionResult.Failed(
            decision.Error ?? new ToolError(fallbackCode, fallbackMessage));

    private async ValueTask<ToolExecutionResult> CompleteWithoutRuntimeAsync(
        ToolInvocationContext context,
        ToolRegistration registration,
        IToolInvocationRecorder recorder,
        ToolExecutionResult result)
    {
        try
        {
            await recorder.RecordTerminalAsync(
                    context,
                    registration,
                    result,
                    TimeSpan.Zero,
                    CancellationToken.None)
                .ConfigureAwait(false);
        }
        finally
        {
            await _hookRunner.RunTerminalAsync(
                    context,
                    registration,
                    result,
                    CancellationToken.None)
                .ConfigureAwait(false);
        }

        return result;
    }
}
