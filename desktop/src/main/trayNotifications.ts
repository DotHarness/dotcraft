import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { buildWorkspaceOpenDeepLink, parseWorkspaceOpenDeepLink } from '../shared/desktopDeepLink'
import { DEFAULT_LOCALE, translate, type AppLocale } from '../shared/locales'
import { isOwnedChannelThreadId } from '../shared/ownedThreads'
import { notificationsSilent, resolveTaskCompletionNotificationMode, type AppSettings } from './settings'
import type { HubEvent } from './desktopHub'
import { createDesktopNotification } from './desktopNotification'
import type { TurnQuestion } from './threadTasks/threadTaskService'
import { notificationPreview } from './notificationPreview'

export interface HubNotificationPayload {
  kind: string | null
  workspacePath?: string | null
  threadId: string | null
  turnId: string | null
  title: string
  body: string | null
  actionUrl: string | null
  openDesktopOnClick: boolean | null
}

function vars(value: unknown): Record<string, string | number> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      typeof item === 'string' || typeof item === 'number'
        ? [[key, item]]
        : typeof item === 'boolean'
          ? [[key, String(item)]]
          : []
    )
  )
}

function text(
  locale: AppLocale,
  key: unknown,
  params: unknown,
  fallback: unknown,
  legacy: unknown
): string | null {
  const value = typeof fallback === 'string' ? fallback : typeof legacy === 'string' ? legacy : null
  if (typeof key !== 'string' || !key.trim()) return value
  const localized = translate(locale, key.trim(), vars(params))
  return localized === key.trim() ? value : localized
}

export function resolveNotificationIconPath(platform: NodeJS.Platform = process.platform): string | null {
  const root = app.isPackaged ? process.resourcesPath : join(__dirname, '../../resources')
  return (
    (platform === 'win32' ? ['icon-notification.png', 'icon.png', 'icon.ico'] : ['icon.png'])
      .map((name) => join(root, name))
      .find(existsSync) ?? null
  )
}

export function parseHubNotificationPayload(
  event: HubEvent,
  locale: AppLocale = DEFAULT_LOCALE
): HubNotificationPayload | null {
  if (event.kind !== 'notification.requested' || !event.data || typeof event.data !== 'object') return null
  const data = event.data as Record<string, unknown>
  const title = text(locale, data.titleKey, data.params, data.fallbackTitle, data.title)?.trim()
  if (!title) return null
  const body = text(locale, data.bodyKey, data.params, data.fallbackBody, data.body)
  return {
    kind: typeof data.kind === 'string' ? data.kind : null,
    workspacePath: typeof data.workspacePath === 'string' ? data.workspacePath : event.workspacePath,
    threadId: typeof data.threadId === 'string' ? data.threadId : null,
    turnId: typeof data.turnId === 'string' ? data.turnId : null,
    title,
    body: body ? notificationPreview(body) : null,
    actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : null,
    openDesktopOnClick: typeof data.openDesktopOnClick === 'boolean' ? data.openDesktopOnClick : null
  }
}

const TASK_COMPLETION_KINDS = new Set(['turnCompleted', 'turnFailed', 'jobResult'])
const APPROVAL_KINDS = new Set(['approvalRequested', 'planConfirmationRequested'])

export function showHubNotification(
  event: HubEvent,
  options: {
    locale: AppLocale
    settings: AppSettings
    isWorkspaceFocused(workspacePath: string): boolean
    isViewingThread(workspacePath: string, threadId: string): boolean
    getTurnQuestion(threadId: string, turnId: string): TurnQuestion | undefined
    claimAttention(threadId: string, turnId: string, requestId: string): boolean
    openWorkspace(workspacePath?: string | null, threadId?: string | null): void
    openExternal(url: string): void
  }
): boolean {
  const payload = parseHubNotificationPayload(event, options.locale)
  if (!payload) return false
  const until = payload.kind === 'inputRequested' || APPROVAL_KINDS.has(payload.kind ?? '') ? 'answered' : 'nextTurn'
  if (payload.kind === 'turnCompleted' && payload.threadId && payload.turnId
    && options.settings.notifications?.questions !== false) {
    const question = options.getTurnQuestion(payload.threadId, payload.turnId)
    if (question) {
      if (!options.claimAttention(payload.threadId, payload.turnId, question.callId)) return false
      payload.kind = 'inputRequested'
      payload.body = notificationPreview(question.ask) || translate(options.locale, 'hub.notification.input_requested.body')
    }
  }
  if ((payload.kind === 'turnCompleted' || payload.kind === 'turnFailed') && isOwnedChannelThreadId(payload.threadId))
    return false
  const workspacePath = payload.workspacePath ?? ''
  const focused = options.isWorkspaceFocused(workspacePath)
  if (TASK_COMPLETION_KINDS.has(payload.kind ?? '')) {
    const mode = resolveTaskCompletionNotificationMode(options.settings)
    if (mode === 'never' || (mode !== 'always' && focused)) return false
  }
  const viewing = payload.threadId ? options.isViewingThread(workspacePath, payload.threadId) : focused
  if (
    APPROVAL_KINDS.has(payload.kind ?? '') &&
    (options.settings.notifications?.approvalRequests === false || viewing)
  )
    return false
  if (payload.kind === 'inputRequested' && (options.settings.notifications?.questions === false || viewing))
    return false
  const { actionUrl } = payload
  const link = actionUrl ? parseWorkspaceOpenDeepLink(actionUrl) : null
  const targetPath = link?.workspacePath ?? payload.workspacePath
  const targetThread = link ? link.threadId : payload.threadId
  const activation = actionUrl && !link
    ? { open: () => options.openExternal(actionUrl) }
    : payload.openDesktopOnClick !== false
      ? {
        open: () => options.openWorkspace(targetPath, targetThread),
        url: targetPath?.trim() ? buildWorkspaceOpenDeepLink(targetPath, targetThread) : undefined
      }
      : undefined
  const notification = createDesktopNotification({
    title: payload.title,
    body: payload.body ?? undefined,
    icon: resolveNotificationIconPath() ?? undefined,
    silent: notificationsSilent(options.settings)
  }, activation, payload.threadId ? { threadId: payload.threadId, until } : undefined)
  if (!notification) return false
  notification.show()
  return true
}
