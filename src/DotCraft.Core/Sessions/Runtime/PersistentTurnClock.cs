using System.Globalization;

namespace DotCraft.Sessions;

internal sealed class PersistentTurnClock(bool clientDeadline, DateTimeOffset start)
{
    public const string CurrentTimeReminderKind = "current_time_reminder";

    private static readonly TimeSpan Budget = TimeSpan.FromHours(24);
    private static readonly TimeSpan RenewAfter = TimeSpan.FromHours(12);
    internal static readonly TimeSpan ReminderInterval = TimeSpan.FromMinutes(3);

    private DateTimeOffset _anchor = start;
    private DateTimeOffset? _lastReminderAt;

    public bool ClientDeadline { get; } = clientDeadline;

    public DateTimeOffset DeadlineAt(DateTimeOffset now)
    {
        if (now - _anchor >= RenewAfter)
            _anchor = now;
        return _anchor + Budget;
    }

    public bool TryConsumeTimeReminder(DateTimeOffset now, bool force)
    {
        if (!ClientDeadline)
            return false;
        if (!force && _lastReminderAt is { } last && now - last < ReminderInterval)
            return false;
        _lastReminderAt = now;
        return true;
    }

    public static string FormatCurrentTimeReminder(DateTimeOffset now) =>
        $"<current_time_reminder>It is {now.UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)} UTC.</current_time_reminder>";
}
