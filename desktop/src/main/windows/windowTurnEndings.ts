import { DEFAULT_LOCALE, normalizeLocale, translate } from '../../shared/locales'
import { isOwnedChannelThreadId } from '../../shared/ownedThreads'
import { createDesktopNotification, withdrawChatNotification } from '../desktopNotification'
import { notificationPreview } from '../notificationPreview'
import { notificationsSilent, resolveTaskCompletionNotificationMode } from '../settings'
import { latestAgentMessage, type LinkedTurnItem } from '../threadTasks/linkedChatReports'
import { isSubAgentThread } from '../workspaceThreadCache'
import { notificationThreadActivation } from './windowNotifications'
import type { DesktopWindowRuntime } from './windowRuntime'
import type { WorkspaceConnectionEntry } from './windowTypes'

interface RuntimeWire {
  running?: boolean
  activeTurnId?: string | null
  hasBackgroundWork?: boolean
  waitingOnApproval?: boolean
  waitingOnInput?: boolean
  waitingOnPlanConfirmation?: boolean
}

interface ThreadWire {
  id?: string
  displayName?: string | null
  runtime?: RuntimeWire | null
}

interface EndedTurnWire {
  id: string
  status?: string
  error?: string | null
  items?: LinkedTurnItem[]
}

/** Call before the thread cache updates, because the previous runtime names the turn that ended. */
export function observeChatNotifications(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  method: string,
  params: unknown
): void {
  withdrawSettledNotification(ctx, method, params)
  observeTurnEnding(ctx, entry, method, params)
}

function withdrawSettledNotification(ctx: DesktopWindowRuntime, method: string, params: unknown): void {
  const { threadId, runtime, readState } = (params ?? {}) as {
    threadId?: string
    runtime?: RuntimeWire
    readState?: { firstUnread?: unknown }
  }
  if (!threadId) return
  if (method === 'thread/status/changed' && runtime) {
    const waiting = runtime.waitingOnApproval || runtime.waitingOnInput || runtime.waitingOnPlanConfirmation
    withdrawChatNotification(threadId, (until) =>
      (until === 'answered' && !waiting) || (until === 'nextTurn' && runtime.running === true)
      || (until === 'turnEnd' && !runtime.running))
  } else if (method === 'thread/readState/changed' && readState && readState.firstUnread == null) {
    // A viewed chat is read at once, which must not take back a notification the user asked to always see.
    const viewing = [...ctx.app.windows.values()].some((window) => window.userInputAutoResolution.isViewing(threadId))
    if (!viewing) withdrawChatNotification(threadId, (until) => until === 'nextTurn')
  }
}

function observeTurnEnding(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  method: string,
  params: unknown
): void {
  if (method !== 'thread/status/changed' || (entry.kind !== 'remote' && ctx.app.hasTray())) return
  const { threadId, runtime } = (params ?? {}) as { threadId?: string; runtime?: RuntimeWire }
  const thread = (entry.threads as ThreadWire[]).find((candidate) => candidate?.id === threadId)
  const endedTurnId = thread?.runtime?.running ? thread.runtime.activeTurnId : undefined
  if (!threadId || !thread || !endedTurnId || !runtime || runtime.running) return
  if (isSubAgentThread(thread)) return
  void notifyTurnEnding(ctx, entry, { ...thread, id: threadId }, endedTurnId, runtime)
    .catch(console.warn)
}

async function notifyTurnEnding(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  thread: ThreadWire & { id: string },
  turnId: string,
  runtime: RuntimeWire
): Promise<void> {
  const { data } = await entry.client.sendRequest<{ data?: EndedTurnWire[] }>('thread/turns/list', {
    threadId: thread.id,
    limit: 1,
    sortDirection: 'descending',
    itemsView: 'summary'
  })
  const turn = data?.[0]
  if (turn?.id !== turnId || (turn.status !== 'completed' && turn.status !== 'failed')) return
  if (turn.status === 'completed' && runtime.hasBackgroundWork) return

  const { notifications } = ctx.settings
  const awaitingPlan = runtime.waitingOnPlanConfirmation === true
  if (awaitingPlan) {
    if (notifications?.approvalRequests === false || ctx.userInputAutoResolution.isViewing(thread.id)) return
  } else {
    if (isOwnedChannelThreadId(thread.id)) return
    if (turn.items?.find((item) => item.type === 'userMessage')?.payload?.triggerKind === 'automation') return
    const question = ctx.app.tasks.turnQuestion(thread.id, turnId)
    if (question && notifications?.questions !== false) {
      ctx.notifyWrapUpQuestion(thread.id, turnId, question.callId)
      return
    }
    const mode = resolveTaskCompletionNotificationMode(ctx.settings)
    if (mode === 'never' || (mode !== 'always' && isProjectFocused(ctx, entry))) return
    if (turn.status === 'completed' && await hasActiveGoal(entry, thread.id)) return
  }
  if (!ctx.app.attentionClaims.claim(thread.id, turnId, 'turnEnding')) return

  const locale = normalizeLocale(ctx.settings.locale ?? DEFAULT_LOCALE)
  const key = awaitingPlan ? 'plan_confirmation_requested' : turn.status === 'failed' ? 'turn_failed' : 'turn_completed'
  const preview = awaitingPlan ? '' : notificationPreview(turn.status === 'failed' ? turn.error : latestAgentMessage(turn.items))
  createDesktopNotification({
    title: thread.displayName?.trim() || translate(locale, 'sidebar.newConversation'),
    body: preview || translate(locale, `hub.notification.${key}.body`),
    silent: notificationsSilent(ctx.settings)
  }, notificationThreadActivation(ctx, entry, thread.id), {
    threadId: thread.id,
    until: awaitingPlan ? 'answered' : 'nextTurn'
  })?.show()
}

async function hasActiveGoal(entry: WorkspaceConnectionEntry, threadId: string): Promise<boolean> {
  try {
    const { goal } = await entry.client.sendRequest<{ goal?: { status?: string } | null }>('thread/goal/get', { threadId })
    return goal?.status === 'active'
  } catch {
    return false
  }
}

function isProjectFocused(ctx: DesktopWindowRuntime, entry: WorkspaceConnectionEntry): boolean {
  return [...ctx.app.windows.values()].some((window) =>
    window.mainWindow?.isDestroyed() === false && window.mainWindow.isFocused()
    && window.workspaceConnections.get(entry.key)?.role === 'foreground')
}
