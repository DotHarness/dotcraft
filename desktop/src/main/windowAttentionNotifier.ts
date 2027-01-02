import { DEFAULT_LOCALE, normalizeLocale, translate } from '../shared/locales'
import type { WorkspaceProjectKind } from '../shared/workspaceProjects'
import type { AttentionClaims } from './attentionClaims'
import { createDesktopNotification, type DesktopNotificationActivation, type NotificationChat } from './desktopNotification'
import { notificationPreview } from './notificationPreview'
import { notificationsSilent, type AppSettings } from './settings'

export const NEW_TASK_OFFER_ATTENTION = 'desktop/newTaskOffer'
export const WRAP_UP_QUESTION_ATTENTION = 'desktop/wrapUpQuestion'
export const DESKTOP_TOOL_CONFIRM_ATTENTION = 'desktop/toolConfirm'

const ATTENTION_REQUESTS: Record<string, {
  setting: 'approvalRequests' | 'questions'
  bodyKey: string
  hubDelivers: boolean
  until: NotificationChat['until']
}> = {
  'item/approval/request': {
    setting: 'approvalRequests',
    bodyKey: 'hub.notification.approval_requested.body',
    hubDelivers: true,
    until: 'answered'
  },
  'item/tool/requestUserInput': {
    setting: 'questions',
    bodyKey: 'hub.notification.input_requested.body',
    hubDelivers: true,
    until: 'answered'
  },
  [NEW_TASK_OFFER_ATTENTION]: {
    setting: 'questions',
    bodyKey: 'hub.notification.new_task_offer.body',
    hubDelivers: false,
    until: 'turnEnd'
  },
  [WRAP_UP_QUESTION_ATTENTION]: {
    setting: 'questions',
    bodyKey: 'hub.notification.input_requested.body',
    hubDelivers: false,
    until: 'nextTurn'
  },
  [DESKTOP_TOOL_CONFIRM_ATTENTION]: {
    setting: 'questions',
    bodyKey: 'hub.notification.input_requested.body',
    hubDelivers: false,
    until: 'turnEnd'
  }
}

export interface WindowAttentionContext {
  connectionKind: WorkspaceProjectKind
  settings: AppSettings
  threads: unknown[]
  isViewingThread: (threadId: string) => boolean
  activation(threadId: string): DesktopNotificationActivation
}

export type WindowAttentionNotifier = (
  method: string,
  params: unknown,
  context: WindowAttentionContext
) => Promise<boolean>

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value.trim() : ''
}

function questionText(fields: Record<string, unknown>): string {
  const question = Array.isArray(fields.questions) ? fields.questions[0] : undefined
  return question && typeof question === 'object' ? stringField(question as Record<string, unknown>, 'question') : ''
}

function chatName(threads: unknown[], threadId: string): string {
  for (const thread of threads) {
    if (thread && typeof thread === 'object' && stringField(thread as Record<string, unknown>, 'id') === threadId) {
      return stringField(thread as Record<string, unknown>, 'displayName')
    }
  }
  return ''
}

export function createWindowAttentionNotifier(
  trayRunning: () => Promise<boolean>,
  claims: AttentionClaims
): WindowAttentionNotifier {
  return async (method, params, context) => {
    const request = ATTENTION_REQUESTS[method]
    if (!request || !params || typeof params !== 'object') return false
    const fields = params as Record<string, unknown>
    const threadId = stringField(fields, 'threadId')
    if (!claims.claim(threadId, stringField(fields, 'turnId'), stringField(fields, 'requestId'))) return false

    if (context.settings.notifications?.[request.setting] === false || context.isViewingThread(threadId)) return false
    if (request.hubDelivers && context.connectionKind !== 'remote' && await trayRunning()) return false
    const notification = createDesktopNotification({
      title: chatName(context.threads, threadId) || 'DotCraft',
      body: notificationPreview(questionText(fields))
        || translate(normalizeLocale(context.settings.locale ?? DEFAULT_LOCALE), request.bodyKey),
      silent: notificationsSilent(context.settings)
    }, context.activation(threadId), threadId ? { threadId, until: request.until } : undefined)
    if (!notification) return false
    notification.show()
    return true
  }
}
