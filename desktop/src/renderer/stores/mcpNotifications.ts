import type { KnownNotificationPayload } from '../../shared/appServerBoundary'
import { translate, type AppLocale } from '../../shared/locales'
import { isCurrentMcpManagementScope } from './mcpManagement'
import { useMcpStore } from './mcpStore'
import { isThreadObservationCurrent } from './threadConnectionStore'
import { addToast } from './toastStore'

export function applyMcpNotification(payload: KnownNotificationPayload, locale: AppLocale): boolean {
  if (payload.method !== 'mcpServer/startupStatus/updated' && payload.method !== 'mcpServer/oauthLogin/completed') return false
  const { connectionKey, connectionId } = payload
  if (!connectionKey || !connectionId) return true
  const scope = { connectionKey, connectionId }

  if (payload.method === 'mcpServer/startupStatus/updated') {
    const { threadId, name, status, durationMs } = payload.params
    const current = threadId != null ? isThreadObservationCurrent(scope) : isCurrentMcpManagementScope(scope)
    if (!current) return true
    if (typeof name === 'string' && name.trim()
      && (status === 'ready' || status === 'failed')
      && typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
      useMcpStore.getState().setStartupStat(connectionKey, name, { status, durationMs, receivedAtMs: Date.now() })
    }
    if (threadId == null && status !== 'starting') useMcpStore.getState().invalidateCatalog()
  } else if (isCurrentMcpManagementScope(scope)) {
    const success = payload.params.success === true
    addToast(translate(locale, success ? 'mcp.oauth.completed' : 'mcp.oauth.failed'), success ? 'success' : 'error')
  }
  return true
}
