namespace DotCraft.Sessions;

public static partial class SubAgentSessionControl
{
    private static async Task ApplyForkTurnsAsync(
        ISessionService sessionService,
        SessionThread childThread,
        SessionThread parentThread,
        string forkTurns,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var source = await ReadForkSourceAsync(sessionService, parentThread, forkTurns, ct);
        var selected = SelectForkTurns(source, forkTurns, childThread.Id, now);
        if (selected.Count > 0)
            childThread.Turns.AddRange(selected);
    }

    private static async Task<SessionThread> ReadForkSourceAsync(
        ISessionService sessionService,
        SessionThread source,
        string forkTurns,
        CancellationToken ct)
    {
        if (source.OmittedTurnCount == 0 || string.Equals(forkTurns, "none", StringComparison.OrdinalIgnoreCase))
            return source;

        var turns = new List<SessionTurn>();
        await foreach (var turn in sessionService.ReadThreadTurnsAsync(
                           source.Id, ThreadHistorySortDirection.Ascending, ct: ct))
        {
            turns.Add(turn);
        }

        return source.WithTurns(turns);
    }

    private static List<SessionTurn> SelectForkTurns(
        SessionThread source,
        string forkTurns,
        string targetThreadId,
        DateTimeOffset now)
    {
        if (string.Equals(forkTurns, "none", StringComparison.OrdinalIgnoreCase))
            return [];

        var stable = source.Turns.Where(turn => !IsActiveTurn(turn)).ToList();
        var active = source.Turns.LastOrDefault(IsActiveTurn);
        if (active?.Input != null)
        {
            stable.Add(new SessionTurn
            {
                Id = active.Id,
                ThreadId = active.ThreadId,
                Status = TurnStatus.Completed,
                Input = active.Input,
                Items = [active.Input],
                StartedAt = active.StartedAt,
                CompletedAt = now,
                OriginChannel = active.OriginChannel,
                Initiator = active.Initiator
            });
        }

        var selected = ForkTurnCloner.Clone(stable);
        RetargetTurns(selected, targetThreadId);
        return selected;
    }

    private static void RetargetTurns(List<SessionTurn> turns, string threadId)
    {
        foreach (var turn in turns)
        {
            turn.ThreadId = threadId;
            foreach (var item in turn.Items)
                item.TurnId = turn.Id;
            turn.Input = turn.Items.FirstOrDefault(item => item.Type == ItemType.UserMessage) ?? turn.Input;
        }
    }

    private static bool IsActiveTurn(SessionTurn turn) =>
        turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput;

    private static string NormalizeForkTurns(string? forkTurns)
    {
        var normalized = NormalizeOptional(forkTurns) ?? "none";
        if (string.Equals(normalized, "none", StringComparison.OrdinalIgnoreCase))
            return "none";
        if (string.Equals(normalized, "all", StringComparison.OrdinalIgnoreCase))
            return "all";

        throw new ArgumentException("'forkTurns' must be 'none' or 'all'.", nameof(forkTurns));
    }
}
