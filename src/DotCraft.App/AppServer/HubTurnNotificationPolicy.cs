using DotCraft.Text;
using DotCraft.Sessions;
using SessionThread = DotCraft.Sessions.SessionThread;

namespace DotCraft.AppServer;

internal sealed record HubTurnNotificationSpec(
    string Kind,
    string BodyKey,
    string Severity);

internal sealed record HubTurnNotificationDecision(
    bool ShouldNotify,
    string DisplayName,
    bool OpenDesktopOnClick,
    string? ThreadId);

internal static class HubTurnNotificationPolicy
{
    private const int MaxPreviewChars = 1_000;

    public static HubTurnNotificationSpec? GetSpec(SessionThreadRuntimeSignal signal, SessionTurn? turn = null) =>
        signal switch
        {
            SessionThreadRuntimeSignal.TurnCompleted
                or SessionThreadRuntimeSignal.TurnCompletedAwaitingPlanConfirmation
                or SessionThreadRuntimeSignal.TurnFailed
                when turn?.Input?.AsUserMessage?.TriggerKind == "automation" => null,
            SessionThreadRuntimeSignal.TurnCompleted => new HubTurnNotificationSpec(
                "turnCompleted",
                "hub.notification.turn_completed.body",
                "success"),
            SessionThreadRuntimeSignal.TurnFailed => new HubTurnNotificationSpec(
                "turnFailed",
                "hub.notification.turn_failed.body",
                "error"),
            SessionThreadRuntimeSignal.TurnCompletedAwaitingPlanConfirmation => new HubTurnNotificationSpec(
                "planConfirmationRequested",
                "hub.notification.plan_confirmation_requested.body",
                "info"),
            SessionThreadRuntimeSignal.ApprovalRequested => new HubTurnNotificationSpec(
                "approvalRequested",
                "hub.notification.approval_requested.body",
                "info"),
            SessionThreadRuntimeSignal.UserInputRequested => new HubTurnNotificationSpec(
                "inputRequested",
                "hub.notification.input_requested.body",
                "info"),
            _ => null
        };

    public static string? GetPreview(SessionThreadRuntimeSignal signal, SessionTurn? turn)
    {
        var text = signal switch
        {
            SessionThreadRuntimeSignal.TurnCompleted => turn?.Items.LastOrDefault(static item =>
                item.AsAgentMessage is { DeliveryMode: not "async" } message && !string.IsNullOrWhiteSpace(message.Text))
                ?.AsAgentMessage?.Text,
            SessionThreadRuntimeSignal.TurnFailed => turn?.Error,
            SessionThreadRuntimeSignal.UserInputRequested => turn?.Items.LastOrDefault(static item =>
                item.Type == ItemType.UserInputRequest)?.AsUserInputRequest?.Questions.FirstOrDefault()?.Question,
            _ => null
        };
        return string.IsNullOrWhiteSpace(text) ? null : Truncate(text.Trim());
    }

    public static string Truncate(string text) =>
        text.Length <= MaxPreviewChars ? text : text[..MaxPreviewChars];

    public static async Task<HubTurnNotificationDecision> ResolveDecisionAsync(
        ISessionService sessionService,
        string threadId,
        SessionThreadRuntimeSignal signal,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var thread = await sessionService.GetThreadAsync(threadId, cancellationToken).ConfigureAwait(false);
            if (ThreadVisibility.IsHidden(thread))
                return Suppress();

            if (IsSubAgentThread(thread))
                return Suppress();

            if (signal == SessionThreadRuntimeSignal.TurnCompleted
                && await sessionService.ContinuesGoalAsync(thread).ConfigureAwait(false))
                return Suppress();

            if (!string.IsNullOrWhiteSpace(thread.DisplayName))
                return Notify(
                    thread.DisplayName.Trim(),
                    IsDesktopOriginThread(thread),
                    thread.Id);

            return Notify(
                FallbackText.Format("hub.notification.thread.default"),
                IsDesktopOriginThread(thread),
                thread.Id);
        }
        catch
        {
            // Notifications are best-effort; falling back keeps turn completion isolated.
            // Without thread metadata, do not attach a Desktop-opening action.
        }

        return Notify(
            FallbackText.Format("hub.notification.thread.default"),
            openDesktopOnClick: false,
            threadId: null);
    }

    public static string BuildDesktopOpenActionUrl(string workspacePath, string threadId)
    {
        var url = "dotcraft://workspace/open?path=" + Uri.EscapeDataString(workspacePath);
        if (!string.IsNullOrWhiteSpace(threadId))
            url += "&threadId=" + Uri.EscapeDataString(threadId);
        return url;
    }

    private static HubTurnNotificationDecision Suppress() =>
        new(false, string.Empty, OpenDesktopOnClick: false, ThreadId: null);

    private static HubTurnNotificationDecision Notify(
        string displayName,
        bool openDesktopOnClick,
        string? threadId) =>
        new(true, displayName, openDesktopOnClick, threadId);

    private static bool IsDesktopOriginThread(SessionThread thread) =>
        string.Equals(thread.OriginChannel, "dotcraft-desktop", StringComparison.OrdinalIgnoreCase);

    private static bool IsSubAgentThread(SessionThread thread)
    {
        if (string.Equals(thread.Source.Kind, ThreadSourceKinds.SubAgent, StringComparison.OrdinalIgnoreCase))
            return true;

        if (string.Equals(thread.OriginChannel, SubAgentThreadOrigin.ChannelName, StringComparison.OrdinalIgnoreCase))
            return true;

        return !string.IsNullOrWhiteSpace(thread.ChannelContext)
            && thread.ChannelContext.StartsWith("thread_", StringComparison.OrdinalIgnoreCase);
    }
}
