using System.Collections.Concurrent;
using DotCraft.Tools.BackgroundTerminals;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    internal static readonly TimeSpan TerminalWaitLimit = TimeSpan.FromMinutes(30);

    private readonly ConcurrentDictionary<string, TerminalWait> _terminalWaits = new(StringComparer.Ordinal);

    internal TimeProvider TerminalWaitClock { get; set; } = TimeProvider.System;

    public bool IsWaitingOnTerminal(string threadId) =>
        _terminalWaits.Any(wait => string.Equals(wait.Value.ThreadId, threadId, StringComparison.Ordinal))
        && TryGetLoadedThread(threadId) is { Status: ThreadStatus.Active, Composition: null or { InheritPrompt: true } }
        && MayWakeForTaskNotifications();

    private void BeginTerminalWait(BackgroundTerminalSnapshot terminal)
    {
        if (!terminal.CompletionNoticeArmed
            || string.IsNullOrWhiteSpace(terminal.TurnId)
            || LongLivedCommand.IsMatch(terminal.Command))
        {
            return;
        }

        var expiry = TerminalWaitClock.CreateTimer(
            _ => EndTerminalWait(terminal.SessionId), null, TerminalWaitLimit, Timeout.InfiniteTimeSpan);
        _terminalWaits[terminal.SessionId] = new TerminalWait(terminal.ThreadId, expiry);
        PublishTerminalWaitChanged(terminal.ThreadId);
        // A remote ending can be published before the start of the same terminal.
        if (AgentFactory.RemoteToolHostClient?.ListTerminals(terminal.ThreadId)
                .Any(remote => remote.SessionId == terminal.SessionId && remote.Status != BackgroundTerminalStatus.Running) == true)
        {
            EndTerminalWait(terminal.SessionId);
        }
    }

    private void HoldTerminalWaitForNotice(string sessionId)
    {
        if (_terminalWaits.TryGetValue(sessionId, out var wait))
            wait.NoticePending = true;
    }

    private void EndTerminalWaitUnlessNoticePending(string sessionId)
    {
        if (_terminalWaits.TryGetValue(sessionId, out var wait) && !wait.NoticePending)
            EndTerminalWait(sessionId);
    }

    private void EndTerminalWait(string sessionId)
    {
        if (!_terminalWaits.TryRemove(sessionId, out var wait))
            return;
        wait.Expiry.Dispose();
        PublishTerminalWaitChanged(wait.ThreadId);
    }

    private void PublishTerminalWaitChanged(string threadId) =>
        ThreadRuntimeSignalForBroadcast?.Invoke(threadId, SessionThreadRuntimeSignal.TerminalWaitChanged, null);

    private sealed class TerminalWait(string threadId, ITimer expiry)
    {
        public readonly string ThreadId = threadId;
        public readonly ITimer Expiry = expiry;
        public volatile bool NoticePending;
    }
}
