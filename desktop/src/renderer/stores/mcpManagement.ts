import type { McpServerRuntimeStatus } from '@dotcraft/sdk/contracts'
import type { AppServerConnectionSource } from '../../shared/appServerBoundary'
import { useConnectionStore } from './connectionStore'
import { useMcpStore, type McpCatalog, type McpServerConfigWire, type McpServerStatusWire } from './mcpStore'

export function currentMcpManagementScope(): AppServerConnectionSource | null {
  const { status, connectionKey, connectionId } = useConnectionStore.getState()
  return status === 'connected' && connectionKey && connectionId ? { connectionKey, connectionId } : null
}

export function isCurrentMcpManagementScope(scope: AppServerConnectionSource): boolean {
  const current = currentMcpManagementScope()
  return current?.connectionKey === scope.connectionKey && current.connectionId === scope.connectionId
}

const STATUS_TIMEOUT_MS = 120_000
const CATALOG_FRESH_MS = 5 * 60_000

export async function loadMcpCatalog(scope: AppServerConnectionSource): Promise<void> {
  const { catalog, catalogRevision: revision } = useMcpStore.getState()
  const previous = catalog && isCurrentMcpManagementScope(catalog.scope) ? catalog : null
  if (previous?.revision === revision && (previous.refreshing || previous.expiresAt > Date.now())) return

  useMcpStore.setState({
    catalog: {
      scope, revision,
      servers: previous?.servers,
      statuses: previous?.statuses ?? {},
      refreshing: true,
      error: null,
      expiresAt: 0
    }
  })

  function update(patch: Partial<McpCatalog>): void {
    const state = useMcpStore.getState()
    if (state.catalog?.scope === scope && state.catalogRevision === revision && isCurrentMcpManagementScope(scope)) {
      useMcpStore.setState({ catalog: { ...state.catalog, ...patch } })
    }
  }

  const config = window.api.appServer.sendConnectionRequest(
    scope.connectionKey, 'mcp/list', {}, undefined, { connectionId: scope.connectionId }
  )
  const discovery = listMcpManagementStatuses(scope).catch(() => null)
  try {
    const { servers } = await config
    update({ servers: (servers ?? []) as McpServerConfigWire[] })
  } catch (error) {
    update({ refreshing: false, error: error instanceof Error ? error.message : String(error) })
    return
  }

  const rows = await discovery
  if (!rows) return update({ refreshing: false })
  const statuses: Record<string, McpServerStatusWire> = {}
  for (const status of rows as McpServerStatusWire[]) statuses[status.name.trim().toLowerCase()] = status
  update({ refreshing: false, statuses, expiresAt: Date.now() + CATALOG_FRESH_MS })
}

export async function listMcpManagementStatuses(
  scope: AppServerConnectionSource,
  serverName?: string
): Promise<McpServerRuntimeStatus[]> {
  const statuses: McpServerRuntimeStatus[] = []
  let cursor: string | null | undefined
  do {
    const page = await window.api.appServer.sendConnectionRequest(scope.connectionKey, 'mcpServerStatus/list', {
      detail: 'toolsAndAuthOnly',
      ...(serverName ? { serverName } : {}),
      ...(cursor ? { cursor } : {})
    }, STATUS_TIMEOUT_MS, { connectionId: scope.connectionId })
    statuses.push(...(page.data ?? []))
    cursor = page.nextCursor
  } while (cursor && isCurrentMcpManagementScope(scope))
  return statuses
}
