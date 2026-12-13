import { normalizeWorkspaceProjectKey } from './workspaceProjectKey'

export type StartScreenMode = 'last' | 'newChat'

export type RestorableMainView = 'conversation' | 'agents' | 'skills' | 'automations'

export interface LastSessionTarget {
  projectKey: string
  mainView: RestorableMainView
  threadId?: string
}

export const RESTORE_LAST_SESSION_ARG = '--dotcraft-restore-last-session'

const RESTORABLE_MAIN_VIEWS = new Set<string>(['conversation', 'agents', 'skills', 'automations'])

export function normalizeStartScreenMode(value: unknown): StartScreenMode {
  return value === 'newChat' ? 'newChat' : 'last'
}

export function isRestorableMainView(value: unknown): value is RestorableMainView {
  return typeof value === 'string' && RESTORABLE_MAIN_VIEWS.has(value)
}

export function normalizeLastSessionTarget(value: unknown): LastSessionTarget | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (typeof record.projectKey !== 'string') return undefined
  const projectKey = normalizeWorkspaceProjectKey(record.projectKey)
  if (!projectKey) return undefined
  const mainView: RestorableMainView = isRestorableMainView(record.mainView) ? record.mainView : 'conversation'
  const threadId = typeof record.threadId === 'string' ? record.threadId.trim() : ''
  if (mainView === 'conversation') {
    if (!threadId) return undefined
    return { projectKey, mainView: 'conversation', threadId }
  }
  return { projectKey, mainView }
}

export function sameLastSessionTarget(
  left: LastSessionTarget | undefined,
  right: LastSessionTarget | undefined
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return left.projectKey === right.projectKey
    && left.mainView === right.mainView
    && (left.threadId ?? '') === (right.threadId ?? '')
}

