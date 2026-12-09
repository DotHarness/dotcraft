using System.Text.RegularExpressions;

namespace DotCraft.Sessions;

/// <summary>
/// Why a Turn started: its trigger and, for work done on behalf of a Turn in another thread, its lineage.
/// </summary>
public sealed partial record TurnOrigin
{
    public const string UserTrigger = "user";

    public string? Trigger { get; init; }

    public string? ParentThreadId { get; init; }

    public string? ParentTurnId { get; init; }

    public string? RootThreadId { get; init; }

    public string? RootTurnId { get; init; }

    public static bool IsValidTrigger(string trigger) => TriggerPattern().IsMatch(trigger);

    /// <summary>
    /// Takes the client's trigger, else the input's trigger kind, else <see cref="UserTrigger"/>. The root falls back
    /// to the parent, else the Turn itself.
    /// </summary>
    public static TurnOrigin Resolve(TurnOrigin? submitted, string? triggerKind, string threadId, string turnId)
    {
        var hasParent = submitted?.ParentThreadId is not null;
        return new TurnOrigin
        {
            Trigger = submitted?.Trigger ?? (string.IsNullOrWhiteSpace(triggerKind) ? UserTrigger : triggerKind),
            ParentThreadId = submitted?.ParentThreadId,
            ParentTurnId = submitted?.ParentTurnId,
            RootThreadId = submitted?.RootThreadId ?? (hasParent ? submitted!.ParentThreadId : threadId),
            RootTurnId = submitted?.RootTurnId ?? (hasParent ? submitted!.ParentTurnId : turnId)
        };
    }

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9:_-]{0,63}$")]
    private static partial Regex TriggerPattern();
}
