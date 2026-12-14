import { useEffect, useMemo } from 'react'
import { useConnectionStore } from '../../../../stores/connectionStore'
import { isCurrentMcpManagementScope, loadMcpCatalog } from '../../../../stores/mcpManagement'
import { readMcpStartupStats, useMcpStore } from '../../../../stores/mcpStore'

export function useMcpManagementData(enabled: boolean) {
  const { status, connectionKey, connectionId } = useConnectionStore()
  const catalogRevision = useMcpStore((state) => state.catalogRevision)
  const catalog = useMcpStore((state) => state.catalog)
  const stats = useMcpStore((state) => connectionKey ? state.startupStatsByWorkspace[connectionKey] : undefined)
  const active = enabled && status === 'connected' && !!connectionKey && !!connectionId
  const current = active && catalog?.scope.connectionKey === connectionKey && catalog.scope.connectionId === connectionId
    ? catalog : null
  const mcpStartupStats = useMemo(() => active
    ? stats ?? readMcpStartupStats(connectionKey)
    : {}, [active, connectionKey, stats])

  async function reloadMcpServers(): Promise<void> {
    if (!active) return
    const scope = { connectionKey, connectionId }
    await window.api.appServer.sendConnectionRequest(connectionKey, 'config/mcpServer/reload', {}, undefined, { connectionId })
    if (isCurrentMcpManagementScope(scope)) useMcpStore.getState().invalidateCatalog()
  }

  useEffect(() => {
    if (active) void loadMcpCatalog({ connectionKey, connectionId })
  }, [active, connectionKey, connectionId, catalogRevision])

  return {
    mcpStatuses: current?.statuses ?? {},
    mcpStartupStats,
    mcpServers: current?.servers ?? [],
    mcpLoading: active && !current?.servers && !current?.error,
    mcpError: current?.error ?? null,
    reloadMcpServers
  }
}
