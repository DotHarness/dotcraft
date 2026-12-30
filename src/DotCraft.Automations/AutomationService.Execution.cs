using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.Logging;
using DotCraft.Channels;
using System.Collections.Concurrent;

namespace DotCraft.Automations;

public sealed partial class AutomationService
{
    /// <summary>Maximum summary length accepted from an automation outcome report.</summary>
    public const int MaxOutcomeSummaryChars = 4000;

    public IAppConfigMonitor? AppConfigMonitor { get; set; }
    private readonly SemaphoreSlim _executionSlots = new(Math.Max(1, config.MaxConcurrentTasks));
    private readonly ConcurrentDictionary<string, AutomationOutcome> _outcomes = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _threadGates = new();
    private sealed class AutomationOutcome(AutomationRun run)
    {
        public AutomationRun Run = run;
        public string? Summary;
        public bool? Important;
    }
    private AutomationOutcome? ActiveOutcome(string threadId, string turnId) =>
        _outcomes.TryGetValue(threadId, out var outcome) && outcome.Run.TurnId == turnId ? outcome : null;

    internal int PauseVersion(AutomationDefinition current, string threadId, string turnId) =>
        ActiveOutcome(threadId, turnId)?.Run is { } run && run.AutomationId == current.Id
            ? run.DefinitionVersion
            : current.Version;

    /// <summary>Records optional semantics for the current attempt without setting execution status.</summary>
    public void ReportOutcome(string threadId, string turnId, string? summary, bool? important)
    {
        if (summary?.Length > MaxOutcomeSummaryChars)
            throw new ArgumentException("automation.outcomeTooLong");
        var outcome = ActiveOutcome(threadId, turnId) ?? throw new InvalidOperationException("automation.noActiveRun");
        outcome.Summary = summary; outcome.Important = important;
    }
    private async Task ExecuteAsync(AutomationDefinition definition, AutomationRun run, bool manual, CancellationToken ct)
    {
        var acquired = false;
        var wakesPersistentThread = false;
        var outcome = new AutomationOutcome(run);
        var chatOrigin = definition.Origin is { IsChat: true };
        SemaphoreSlim? threadGate = null;
        try
        {
            await SaveRunAsync(run);
            if (!manual && (await ReadAsync(definition.Id, ct)).Status != "active")
                throw new OperationCanceledException("automation.pausedBeforeDispatch");
            var client = _client!;
            string threadId;
            if (definition.ExecutionMode == "thread")
            {
                threadId = definition.TargetThreadId!;
                var targetGate = _threadGates.GetOrAdd(threadId, _ => new SemaphoreSlim(1, 1));
                await targetGate.WaitAsync(ct); threadGate = targetGate;
                while (true)
                {
                    var thread = await client.TryGetThreadAsync(threadId, ct);
                    if (thread == null || thread.Status == ThreadStatus.Archived) throw new InvalidOperationException("automation.targetUnavailable");
                    wakesPersistentThread = thread.Configuration?.Reasoning is { Enabled: true, Effort: ModelReasoningEffort.Persistent };
                    if (!thread.Turns.Any(t => t.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput)) break;
                    if (!manual && (await ReadAsync(definition.Id, ct)).Status != "active") throw new OperationCanceledException("automation.pausedBeforeDispatch");
                    await Task.Delay(TimeSpan.FromSeconds(2), ct);
                }
            }
            else
            {
                await _executionSlots.WaitAsync(ct); acquired = true;
                var threadConfig = new ThreadConfiguration();
                if (!string.IsNullOrWhiteSpace(definition.AgentProfileId))
                {
                    var profiles = new AgentProfileStore(client.DataPath, client.UserDataPath);
                    var profile = profiles.Read(definition.AgentProfileId);
                    threadConfig = profile.ProviderPreference == null
                        ? profiles.ResolveProfileConfiguration(definition.AgentProfileId)
                        : profiles.ResolveProfileConfiguration(definition.AgentProfileId, AppConfigMonitor?.Current
                            ?? throw new InvalidOperationException("automation.profileConfigurationUnavailable"));
                    threadConfig.AgentProfileId = definition.AgentProfileId;
                }
                threadConfig.Mode = "agent";
                // Every run of one automation is a fresh Thread, so its memory belongs to the automation.
                threadConfig.MemoryScope = definition.Id;
                threadConfig.ApprovalPolicy = ApprovalPolicy.AutoApprove;
                threadConfig.RequireApprovalOutsideWorkspace = definition.ApprovalPolicy == "fullAuto";
                threadId = await client.CreateThreadAsync(RunChannel, "run-" + run.Id, definition.Id, threadConfig, ct, definition.Name);
                run = run with { ThreadId = threadId };
                await SaveRunAsync(run);
                if (definition.WorkspaceMode == "worktree")
                    run = run with { Worktree = await client.EnsureRunWorktreeAsync(threadId, run.Id, ct) };
            }
            if (!acquired) { await _executionSlots.WaitAsync(ct); acquired = true; }
            run = run with { ThreadId = threadId, Status = "running", StartedAt = DateTimeOffset.UtcNow };
            _outcomes[threadId] = outcome;
            await SaveRunAsync(run);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            if (config.TurnTimeout > TimeSpan.Zero && !wakesPersistentThread) timeout.CancelAfter(config.TurnTimeout);
            var prompt = definition.Prompt;
            if (chatOrigin)
                prompt += "\n\nSend requested updates with SendChannelMessage. If nothing changed, stay silent unless a report is due.";
            else if (definition.NotificationPolicy == "important")
                prompt += "\n\nCall Automation(action: report, important: false) for unchanged or pending checks unless a report is due.";
            if (definition.Schedule.Kind != "at" && definition.Status == "active")
                prompt += $"\n\nWhen a specified stopping condition is met, call Automation(action: pause, automationId: \"{definition.Id}\") and report whether it succeeded.";
            var origin = definition.Origin;
            using var channelScope = origin == null ? null : ChannelSessionScope.Set(new ChannelSessionInfo
            {
                Channel = origin.Channel, UserId = origin.UserId, GroupId = origin.GroupId, DefaultDeliveryTarget = origin.DeliveryTarget,
                Chat = origin.Chat
            });
            var completed = false;
            await foreach (var evt in client.SubmitTurnAsync(threadId, prompt, timeout.Token,
                new TurnTriggerInfo { Kind = "automation", Label = definition.Name, RefId = definition.Id },
                async token =>
                {
                    if (!manual && (await ReadAsync(definition.Id, token)).Status != "active")
                        throw new OperationCanceledException("automation.pausedBeforeDispatch");
                }))
            {
                if (evt.TurnId != null && evt.TurnId != run.TurnId)
                {
                    run = run with { TurnId = evt.TurnId };
                    outcome.Run = run;
                    await SaveRunAsync(run);
                }
                if (evt.EventType == SessionEventType.TurnFailed) throw new InvalidOperationException(evt.TurnFailedPayload?.Error ?? "automation.turnFailed");
                if (evt.EventType == SessionEventType.TurnCancelled) throw new OperationCanceledException("automation.turnCancelled");
                if (evt.EventType == SessionEventType.TurnCompleted)
                {
                    completed = true;
                    var summary = evt.TurnPayload?.Items.LastOrDefault(i => i.Type == ItemType.AgentMessage)?.AsAgentMessage?.Text;
                    run = run with { Summary = summary, Status = "succeeded" };
                }
            }
            if (!completed) throw new InvalidOperationException("automation.turnEndedWithoutResult");
            if (!chatOrigin) run = run with { Summary = outcome.Summary ?? run.Summary };
        }
        catch (OperationCanceledException ex)
        { run = run with { Status = ct.IsCancellationRequested ? "interrupted" : "cancelled", Error = ex.Message }; }
        catch (Exception ex)
        { logger.LogWarning(ex, "Automation {Id} failed", definition.Id); run = run with { Status = "failed", Error = ex.Message }; }
        finally
        {
            run = run with { CompletedAt = DateTimeOffset.UtcNow };
            try
            {
                await SaveRunAsync(run);
                var deliver = DeliverAsync != null && (chatOrigin
                    ? run.Status != "succeeded" && run.Error != "automation.pausedBeforeDispatch"
                    : run.Status != "succeeded" || definition.NotificationPolicy != "failures"
                        && (definition.NotificationPolicy != "important" || outcome.Important != false));
                if (deliver)
                {
                    try
                    {
                        using var deliveryTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
                        await DeliverAsync!(definition, run, deliveryTimeout.Token).WaitAsync(deliveryTimeout.Token);
                        run = run with { DeliveryStatus = "sent" };
                    }
                    catch (Exception ex) { run = run with { DeliveryStatus = "failed", DeliveryError = ex.Message }; }
                }
                else run = run with { DeliveryStatus = "skipped" };
                await SaveRunAsync(run);
                await _gate.WaitAsync(CancellationToken.None);
                try
                {
                    if (!manual && definition.Schedule.Kind == "at" && _definitions.TryGetValue(definition.Id, out var current)
                        && current.Status == "active" && current.NextRunAt == null && current.Schedule.HasSameOccurrences(definition.Schedule))
                    {
                        var ended = CompleteOneShot(current);
                        await _store.SaveAsync(ended, CancellationToken.None); _definitions[ended.Id] = ended;
                    }
                }
                finally { _gate.Release(); }
                await NotifyAsync(await ReadAsync(definition.Id), definition.Id, false);
            }
            catch (Exception ex) { logger.LogError(ex, "Failed to persist automation completion {Id}", definition.Id); }
            finally
            {
                await _gate.WaitAsync(CancellationToken.None);
                try { _running.Remove(definition.Id); }
                finally { _gate.Release(); }
                if (run.ThreadId != null) _outcomes.TryRemove(run.ThreadId, out _);
                if (acquired) _executionSlots.Release();
                threadGate?.Release();
            }
        }
    }

}
