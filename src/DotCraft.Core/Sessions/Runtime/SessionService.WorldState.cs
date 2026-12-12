using DotCraft.Agents;
using DotCraft.Channels;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.WorldState;
using DotCraft.Memory;
using DotCraft.Tools;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed record WorldStateTurnUpdate(
        IReadOnlyList<ChatMessage> Items,
        WorldStateRender Render,
        bool Full);

    private async Task<WorldStateTurnUpdate> BuildWorldStateUpdateAsync(
        SessionThread thread,
        string turnId,
        string workspacePath,
        ThreadWorkspaceContext location,
        IReadOnlyList<ChatMessage> history,
        ThreadContextCarrier carrier,
        AgentModeManager? modeManager,
        bool hasActivePlan,
        ThreadGoal? threadGoal,
        string? sessionStartHookContext,
        ClientSurface? clientSurface,
        bool forceFull = false,
        CancellationToken ct = default)
    {
        var world = WorldStateComposer.Build(
            [
                .. agentFactory.RuntimeContext.WorldStateSections,
                .. agentFactory.RuntimeContext.Contributions?.Resolve<IWorldStateSection>(thread.Id) ?? []
            ],
            logger);

        var instructions = ResolveAgentInstructions(thread, workspacePath);
        RecordAgentInstructionsSnapshot(thread.Id, instructions);
        var memoryStores = ResolveMemoryIndexStores(thread.Configuration);
        _runtimeRegistry.TryGetRuntime(thread.Id, out var runtime);
        var persistent = runtime != null && runtime.TryGetTurn(turnId, out var turnRuntime) ? turnRuntime.Persistent : null;
        var now = DateTimeOffset.UtcNow;
        var context = new WorldStateContext
        {
            Thread = thread,
            ModeManager = modeManager,
            WorkspacePath = location.Cwd,
            WorkspaceRoots = location.RuntimeWorkspaceRoots,
            AgentInstructions = instructions.Content,
            ClientContext = thread.Source.SubAgent == null
                ? () => ClientContextSection.Compose(
                    agentFactory.RuntimeContext.ThreadSystemPromptContextProviders,
                    new ThreadSystemPromptContext(thread.Id, thread.WorkspacePath, thread.OriginChannel))
                : null,
            HasActivePlan = hasActivePlan,
            ThreadGoal = threadGoal,
            PersistentModeInstructions = persistent == null
                ? null
                : PersistentModeSection.Render(
                    IsToolAvailable(runtime?.LatestToolSnapshot, AsyncQuestionTool) ? AsyncQuestionTool : null),
            PersistentTurnBudget = persistent is { ClientDeadline: true }
                ? new PersistentTurnBudget(
                    turnId,
                    persistent.DeadlineAt(now),
                    ResolveCurrentTimeToolName(runtime?.LatestToolSnapshot))
                : null,
            SessionStartHookContext = sessionStartHookContext,
            MemoryStore = memoryStores?.Own,
            PersonalMemoryStore = memoryStores?.Personal,
            AttachedMemoryStores = memoryStores?.Attached ?? [],
            Skills = ResolveSkillCatalog(thread),
            SkillViewAvailable = IsToolAvailable(runtime?.LatestToolSnapshot, "SkillView"),
            ContextWindowTokens = (runtime?.ActiveCompactionPipeline ?? GetCompactionPipelineForThread(thread.Id, thread)).EffectiveContextWindow,
            SubAgentModels = ResolveSubAgentModels(thread.Id, turnId),
            ClientSurface = clientSurface
        };

        var baseline = !forceFull && runtime != null
            ? runtime.WorldStateBaseline
            : null;
        var full = baseline == null;
        var render = world.Render(context, baseline, SectionIdsInHistory(history));

        var items = render.Fragments
            .Select(fragment => fragment.SectionId == AgentsMdSection.SectionId
                ? AgentInstructionsHistory.Create(fragment.Text)
                : ThreadContextItems.Create(
                    carrier,
                    WorldStateComposer.ItemKind(fragment.SectionId),
                    fragment.Text))
            .ToList();
        if (persistent?.TryConsumeTimeReminder(now, force: forceFull) == true)
        {
            items.Add(ThreadContextItems.Create(
                carrier,
                PersistentTurnClock.CurrentTimeReminderKind,
                PersistentTurnClock.FormatCurrentTimeReminder(now)));
        }
        if (!forceFull && await BuildStaleTaskListReminderAsync(thread, history, carrier, ct).ConfigureAwait(false) is { } staleList)
            items.Add(staleList);

        return new WorldStateTurnUpdate(items, render, full);
    }

    internal static (string Message, string ErrorCode)? ValidatePersistentExecutionConstraints(
        SessionThread thread,
        bool isChatGptOAuth,
        ProviderReasoningEffort? turnReasoning)
    {
        if (turnReasoning != ProviderReasoningEffort.Persistent
            || thread.Source.SubAgent != null)
        {
            return null;
        }

        if (isChatGptOAuth)
        {
            if (thread.Composition is { InheritPrompt: false })
            {
                return (
                    "ChatGPT subscription Persistent reasoning requires the default prompt and is not supported with a replacement system prompt.",
                    "persistent_requires_inherited_prompt");
            }

            return null;
        }

        if (!SupportsServerManagedProviderHistory(thread))
        {
            return (
                "API-key Persistent reasoning requires server-managed provider history and is not supported with client-managed history.",
                "persistent_requires_server_history");
        }

        if (thread.Composition is { InheritTools: false })
        {
            return (
                "API-key Persistent reasoning requires the provider's hosted clock tool and is not supported with explicit exact tool selection.",
                "persistent_requires_hosted_clock");
        }

        return null;
    }

    private const string AsyncQuestionTool = "RequestUserInputAsync";

    private static string ResolveCurrentTimeToolName(EffectiveToolSnapshot? snapshot)
    {
        if (snapshot is null)
            return PersistentTurnBudgetSection.DefaultCurrentTimeTool;
        var canonical = new ToolName(UserCoordinationToolSource.ClockNamespace, nameof(UserCoordinationTools.CurrentTime));
        if (snapshot.ProviderFlatNames.TryGetValue(canonical, out var flatName) && !string.IsNullOrWhiteSpace(flatName))
            return flatName;
        foreach (var entry in snapshot.ProviderFlatNames)
        {
            if (string.Equals(entry.Key.Name, nameof(UserCoordinationTools.CurrentTime), StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(entry.Value))
                return entry.Value;
        }
        return PersistentTurnBudgetSection.DefaultCurrentTimeTool;
    }

    private static bool IsToolAvailable(EffectiveToolSnapshot? snapshot, string name) =>
        snapshot is null
        || snapshot.ModelVisibleDefinitions
            .Concat(snapshot.ModelHiddenDefinitions)
            .Concat(snapshot.DeferredDefinitions.Values.SelectMany(static group => group))
            .Any(definition => string.Equals(
                snapshot.ProviderFlatNames[definition.Name],
                name,
                StringComparison.OrdinalIgnoreCase));

    private async Task<ChatMessage?> BuildStaleTaskListReminderAsync(
        SessionThread thread,
        IReadOnlyList<ChatMessage> history,
        ThreadContextCarrier carrier,
        CancellationToken ct)
    {
        if (!TaskListReminders.IsStale(history)
            || agentFactory.PlanStore?.LoadStructuredPlan(thread.Id) is not { } plan
            || !TaskListReminders.IsOpen(plan))
            return null;

        var todoWriteCallIds = CollectCodeModeTodoWriteCallIds(thread.Turns);
        if (!TaskListReminders.IsStale(history, todoWriteCallIds))
            return null;

        if (thread.OmittedTurnCount > 0)
        {
            var residentIds = thread.Turns.Select(static turn => turn.Id).ToHashSet(StringComparer.Ordinal);
            var scannedOmitted = 0;
            await foreach (var persistedTurn in ReadThreadTurnsAsync(thread.Id, ThreadHistorySortDirection.Descending, ct: ct).ConfigureAwait(false))
            {
                if (residentIds.Contains(persistedTurn.Id))
                    continue;
                CollectCodeModeTodoWriteCallIds(persistedTurn, ref todoWriteCallIds);
                if (!TaskListReminders.IsStale(history, todoWriteCallIds))
                    return null;
                if (++scannedOmitted >= TaskListReminders.AssistantMessagesBeforeReminder)
                    break;
            }
        }

        return ThreadContextItems.Create(carrier, TaskListReminders.StaleKind, TaskListReminders.Stale(plan));
    }

    private static HashSet<string>? CollectCodeModeTodoWriteCallIds(IEnumerable<SessionTurn> turns)
    {
        HashSet<string>? ids = null;
        foreach (var turn in turns)
            CollectCodeModeTodoWriteCallIds(turn, ref ids);
        return ids;
    }

    private static void CollectCodeModeTodoWriteCallIds(SessionTurn turn, ref HashSet<string>? ids)
    {
        foreach (var item in turn.Items)
        {
            if (string.IsNullOrEmpty(item.InvocationSourceId))
                continue;
            if (item.Payload is ToolCallPayload { Namespace: null, ToolName: "TodoWrite" }
                or ToolResultPayload { Namespace: null, ToolName: "TodoWrite" })
            {
                ids ??= new HashSet<string>(StringComparer.Ordinal);
                ids.Add(item.InvocationSourceId);
            }
        }
    }

    private void CommitWorldStateUpdate(
        string threadId,
        string turnId,
        WorldStateTurnUpdate update,
        AgentModeManager? modeManager)
    {
        var origin = "none";
        if (_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
        {
            origin = runtime.WorldStateBaselineOrigin;
            runtime.WorldStateBaseline = update.Render.Snapshot;
            runtime.WorldStateBaselineOrigin = "memory";
        }

        RecordWorldStateDiagnostic(threadId, turnId, update, origin);

        // The mode section carries the exit-from-plan notice, so the one-shot is spent on delivery.
        if (modeManager?.JustSwitchedFromPlan == true)
            modeManager.AcknowledgeTransition();
    }

    private void RecordWorldStateDiagnostic(
        string threadId,
        string turnId,
        WorldStateTurnUpdate update,
        string baselineSource)
    {
        if (TraceCollector is not { } trace)
            return;

        var fragments = update.Render.Fragments;
        var status = fragments.Count == 0
            ? "unchanged"
            : update.Full ? "full" : "emitted";
        trace.RecordWorldState(
            threadId,
            turnId,
            status,
            [.. fragments.Select(static fragment => fragment.SectionId)],
            fragments.Count == 0
                ? null
                : string.Join("\n\n", fragments.Select(static fragment => fragment.Text)),
            update.Render.SilentSectionIds,
            [.. update.Render.Faults.Select(static fault =>
                new WorldStateSectionSuppression(fault.SectionId, fault.Reason))],
            baselineSource);
    }

    private async Task<IReadOnlyList<ChatMessage>> DrainWorldStateMessagesAsync(
        SessionThread thread,
        string workspacePath,
        ToolLocation location,
        string turnId,
        IReadOnlyList<ChatMessage> history,
        ThreadContextCarrier carrier,
        AgentModeManager? modeManager,
        string? sessionStartHookContext,
        CancellationToken ct)
    {
        if (thread.Composition?.InheritPrompt == false)
            return [];

        var hasActivePlan = agentFactory.PlanStore?.HasActivePlan(thread.Id) == true;
        var goal = GoalsEnabled
            ? await persistence.GetThreadGoalAsync(thread.Id, ct).ConfigureAwait(false)
            : null;

        var update = await BuildWorldStateUpdateAsync(
            thread,
            turnId,
            workspacePath,
            location.Current,
            history,
            carrier,
            modeManager,
            hasActivePlan,
            goal,
            sessionStartHookContext,
            clientSurface: null,
            ct: ct).ConfigureAwait(false);
        CommitWorldStateUpdate(thread.Id, turnId, update, modeManager);
        return update.Items;
    }

    private async Task RestoreWorldStateBaselineAsync(SessionThread thread, CancellationToken ct)
    {
        if (!_runtimeRegistry.TryGetRuntime(thread.Id, out var runtime) || runtime.WorldStateBaselineRestored)
            return;

        runtime.WorldStateBaselineRestored = true;
        if (thread.Ephemeral)
            return;

        var baseline = await persistence.LoadWorldStateBaselineAsync(thread, ct).ConfigureAwait(false);
        runtime.WorldStateBaseline = baseline;
        runtime.PersistedWorldStateBaseline = baseline;
        runtime.WorldStateBaselineOrigin = baseline == null ? "none" : "rollout";
    }

    private async Task PersistWorldStateAsync(SessionThread thread, string turnId)
    {
        if (thread.Ephemeral
            || !_runtimeRegistry.TryGetRuntime(thread.Id, out var runtime)
            || runtime.WorldStateBaseline is not { } current)
        {
            return;
        }

        var persisted = runtime.PersistedWorldStateBaseline;
        var full = persisted == null;
        var state = full ? current.ToJsonObject() : current.MergePatchFrom(persisted!);
        if (state == null)
            return;

        try
        {
            await persistence
                .AppendWorldStateAsync(thread.Id, turnId, full, state, CancellationToken.None)
                .ConfigureAwait(false);
            runtime.PersistedWorldStateBaseline = current;
        }
        catch (Exception ex)
        {
            // A missed record only costs the next resume a full restatement.
            logger?.LogWarning(ex, "Could not record the world state for thread {ThreadId}.", thread.Id);
        }
    }

    private void InheritWorldStateBaseline(
        string parentThreadId,
        string childThreadId,
        IReadOnlyList<ChatMessage> forkHistory)
    {
        if (!_runtimeRegistry.TryGetRuntime(parentThreadId, out var parent)
            || parent.WorldStateBaseline is not { } baseline
            || !_runtimeRegistry.TryGetRuntime(childThreadId, out var child))
        {
            return;
        }

        var inherited = SectionIdsInHistory(forkHistory);
        var state = baseline.ToJsonObject();
        foreach (var id in state.Select(static section => section.Key).ToArray())
        {
            if (!inherited.Contains(id))
                state.Remove(id);
        }

        child.WorldStateBaseline = state.Count == 0 ? null : WorldStateSnapshot.FromJsonObject(state);
        // The fork checkpoint is the newest one in the child rollout, so its first record is a full snapshot.
        child.WorldStateBaselineRestored = true;
        child.WorldStateBaselineOrigin = child.WorldStateBaseline == null ? "none" : "fork";
    }

    private void ResetWorldStateBaseline(string threadId, string reason)
    {
        if (!_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
            return;

        runtime.WorldStateBaseline = null;
        runtime.PersistedWorldStateBaseline = null;
        runtime.WorldStateBaselineRestored = true;
        runtime.WorldStateBaselineOrigin = "none";
        logger?.LogDebug("Reset world state baseline for thread {ThreadId}: {Reason}", threadId, reason);
    }

    private void ReloadWorldStateBaselineOnNextTurn(string threadId)
    {
        if (!_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
            return;

        runtime.WorldStateBaseline = null;
        runtime.PersistedWorldStateBaseline = null;
        runtime.WorldStateBaselineRestored = false;
        runtime.WorldStateBaselineOrigin = "none";
    }

    private SubAgentModelCatalogSnapshot? ResolveSubAgentModels(string threadId, string turnId)
    {
        if (!_runtimeRegistry.TryGetRuntime(threadId, out var runtime))
            return null;
        return runtime.TryGetTurn(turnId, out var turn)
            && turn.Context?.Resources is { IsCompletedSuccessfully: true } resources
                ? resources.Result.SubAgentModels
                : runtime.SubAgentModels;
    }

    private ThreadMemoryStores? ResolveMemoryIndexStores(ThreadConfiguration? config)
    {
        // A Thread running on caller-supplied instructions has no memory instructions, so it gets no index either.
        if (config?.MemoryEnabled == false
            || config is { UseToolProfileOnly: true } && !string.IsNullOrWhiteSpace(config.AgentInstructions))
        {
            return null;
        }

        return ResolveMemoryStores(config);
    }

    private static IReadOnlySet<string> SectionIdsInHistory(IReadOnlyList<ChatMessage> history)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var message in history)
        {
            if (AgentInstructionsHistory.IsInstructions(message))
                ids.Add(AgentsMdSection.SectionId);
            if (WorldStateComposer.SectionIdFromItemKind(ThreadContextItems.GetKind(message)) is { } id)
                ids.Add(id);
        }

        return ids;
    }
}
