using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private bool InterruptMessageEnabled =>
        (_appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config).AgentInterruptMessageEnabled;

    private bool InstantInterruptEnabled =>
        (_appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config).InstantInterruptEnabled;

    private async Task CommitInterruptedTurnAsync(
        SessionThread thread,
        SessionTurn turn,
        TurnExecutionState execution,
        TurnCommitter committer,
        bool initialInputRecorded,
        IProviderConversationHistory? providerHistory)
    {
        var appendMarker = execution.IntentionallyInterrupted && InterruptMessageEnabled;
        if (committer.Session == null && (thread.Ephemeral || appendMarker))
        {
            List<ChatMessage> previous;
            if (thread.Ephemeral
                && _runtimeRegistry.TryGetRuntime(thread.Id, out var existingRuntime)
                && existingRuntime.EphemeralHistory is { } inMemory)
                previous = inMemory.Select(message => message.Clone()).ToList();
            else
                (previous, committer.ResidentBaseline) =
                    await LoadServerModelHistoryAsync(thread, turn.Id, CancellationToken.None);
            committer.PersistedModelHistoryCount = previous.Count;
            previous.AddRange(ThreadStore.BuildModelVisibleHistoryFromTurn(turn, Persistence.BlobStore));
            committer.Session = previous;
        }
        else if (committer.Session != null && !initialInputRecorded)
        {
            committer.Session.AddRange(ThreadStore.BuildModelVisibleHistoryFromTurn(turn, Persistence.BlobStore));
        }
        if (appendMarker)
        {
            var marker = TurnInterruption.Create(turn.Id, ResolveThreadContextCarrier(thread));
            await AppendProviderInterruptionAsync(thread, turn, marker, providerHistory, CancellationToken.None);
            committer.Session!.Add(marker);
        }
        await committer.CommitAsync();
    }

    private async Task AppendProviderInterruptionAsync(
        SessionThread thread, SessionTurn turn, ChatMessage marker,
        IProviderConversationHistory? context, CancellationToken ct)
    {
        context ??= await LoadInterruptionProviderHistoryAsync(thread, turn, ct);
        if (context == null)
            return;
        var snapshot = context.CaptureOpaqueSnapshot();
        var pending = new List<ChatMessage>();
        if (!string.Equals(snapshot.CoveredThroughTurnId, turn.Id, StringComparison.Ordinal))
        {
            var (canReuse, priorPending) = await TryResolvePendingPreSamplingTailAsync(
                    thread,
                    turn.Id,
                    snapshot,
                    ct)
                .ConfigureAwait(false);
            if (!canReuse)
                return;
            if (priorPending.Count > 0)
                pending.AddRange(priorPending);
            pending.AddRange(ThreadStore.BuildModelVisibleHistoryFromTurn(turn, Persistence.BlobStore));
        }
        pending.Add(marker);
        await context.AppendLocalInputAsync(pending, ct);
        if (thread.Ephemeral && _runtimeRegistry.TryGetRuntime(thread.Id, out var runtime))
            runtime.ResponsesProviderHistorySnapshot = context.CaptureOpaqueSnapshot();
    }

    private async Task<IProviderConversationHistory?> LoadInterruptionProviderHistoryAsync(
        SessionThread thread, SessionTurn turn, CancellationToken ct)
    {
        if (!SupportsServerManagedProviderHistory(thread))
            return null;

        var config = _appConfigMonitor?.Current ?? agentFactory.RuntimeContext.Config;
        var model = agentFactory.RuntimeContext.ChatClientRegistry.ResolveMainRuntime(
            config, thread.Configuration?.ProviderId, thread.Configuration?.Model);
        if (!model.IsOpenAIResponses)
            return null;

        var factory = agentFactory.RuntimeContext.ChatClientRegistry.GetProviderService<IProviderHistorySessionFactory>(model);
        if (factory == null)
            return null;
        var identity = ThreadConversationIdentity.Create(thread, turn,
            GetOrCreateResponsesContextWindow(thread.Id).CurrentWindowId, ProviderRequestKind.Turn);
        var snapshot = thread.Ephemeral && _runtimeRegistry.TryGetRuntime(thread.Id, out var existing)
            && existing.ResponsesProviderHistorySnapshot is { } inMemory
                ? inMemory
                : ToOpaqueHistory(model, identity,
                    await persistence.LoadResidentProviderHistoryAsync(thread, identity.ContextWindowId, ct));
        // An empty native baseline will be populated from neutral history on the next request.
        if (snapshot.Items.Count == 0
            || snapshot.Identity.ProviderId != model.ProviderId
            || snapshot.Identity.Protocol != model.Protocol
            || snapshot.Identity.Model != model.Model)
            return null;
        identity = identity with { ContextWindowId = snapshot.Identity.ContextWindowId };
        return factory.CreateSession(model, identity, snapshot, [],
            thread.Ephemeral ? null : new SessionProviderHistorySink(persistence));
    }
}
