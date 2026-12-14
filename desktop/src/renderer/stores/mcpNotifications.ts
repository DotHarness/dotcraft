import type { KnownNotificationPayload } from '../../shared/appServerBoundary'
import { translate, type AppLocale } from '../../shared/locales'
import { isCurrentMcpManagementScope } from './mcpManagement'
import { useMcpStore } from './mcpStore'
import { isThreadObservationCurrent } from './threadConnectionStore'
import { addToast } from './toastStore'

export function applyMcpNotification(payload: KnownNotificationPayload, locale: AppLocale): boolean {
  const { connectionKey, connectionId } = payload
  if (payload.method === 'config/changed') {
    if (payload.params.regions?.includes('mcp') && connectionKey && connectionId
      && isCurrentMcpManagementScope({ connectionKey, connectionId })) {
      useMcpStore.getState().invalidateCatalog()
    }
    return false
  }
  if (payload.method !== 'mcpServer/startupStatus/updated' && payload.method !== 'mcpServer/oauthLogin/completed') return false
  if (!connectionKey || !connectionId) return true
  const scope = { connectionKey, connectionId }

  if (payload.method === 'mcpServer/startupStatus/updated') {
    const { threadId, name, status, durationMs } = payload.params
    const current = threadId != null ? isThreadObservationCurrent(scope) : isCurrentMcpManagementScope(scope)
    if (!current || payload.params.origin?.kind === 'thread') return true
    if (typeof name === 'string' && name.trim()
      && (status === 'ready' || status === 'failed')
      && typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
      const { origin, transport } = payload.params
      useMcpStore.getState().setStartupStat(connectionKey, name, {
        status, durationMs, receivedAtMs: Date.now(),
        originKind: origin?.kind, pluginId: origin?.pluginId, transport
      })
    }
    if (threadId == null && status !== 'starting') useMcpStore.getState().invalidateCatalog()
  } else if (isCurrentMcpManagementScope(scope)) {
    const success = payload.params.success === true
    if (success && payload.params.threadId == null) useMcpStore.getState().invalidateCatalog()
    addToast(translate(locale, success ? 'mcp.oauth.completed' : 'mcp.oauth.failed'), success ? 'success' : 'error')
  }
  return true
}
