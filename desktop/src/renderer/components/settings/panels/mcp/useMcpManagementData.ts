import { useEffect, useMemo, useState } from 'react'
import { useConnectionStore } from '../../../../stores/connectionStore'
import { isCurrentMcpManagementScope, listMcpManagementStatuses } from '../../../../stores/mcpManagement'
import { readMcpStartupStats, useMcpStore, type McpServerConfigWire, type McpServerStatusWire } from '../../../../stores/mcpStore'

export function useMcpManagementData(enabled: boolean) {
  const { status, connectionKey, connectionId } = useConnectionStore()
  const catalogRevision = useMcpStore((state) => state.catalogRevision)
  const mcpStatuses = useMcpStore((state) => state.statuses)
  const stats = useMcpStore((state) => connectionKey ? state.startupStatsByWorkspace[connectionKey] : undefined)
  const mcpStartupStats = useMemo(() => enabled && status === 'connected' && connectionKey
    ? stats ?? readMcpStartupStats(connectionKey)
    : {}, [enabled, status, connectionKey, stats])
  const [mcpServers, setMcpServers] = useState<McpServerConfigWire[]>([])
  const [mcpLoading, setMcpLoading] = useState(false)
  const [mcpError, setMcpError] = useState<string | null>(null)

  async function reloadMcpServers(): Promise<void> {
    if (!connectionKey || !connectionId) return
    const scope = { connectionKey, connectionId }
    await window.api.appServer.sendConnectionRequest(connectionKey, 'config/mcpServer/reload', {}, undefined, { connectionId })
    if (isCurrentMcpManagementScope(scope)) useMcpStore.getState().invalidateCatalog()
  }

  useEffect(() => {
    setMcpServers([])
    setMcpError(null)
    useMcpStore.getState().setStatuses([])
    if (!enabled || status !== 'connected' || !connectionKey || !connectionId) {
      setMcpLoading(false)
      return
    }
    const scope = { connectionKey, connectionId }
    let cancelled = false
    const current = () => !cancelled && isCurrentMcpManagementScope(scope)
      && useMcpStore.getState().catalogRevision === catalogRevision

    setMcpLoading(true)
    void window.api.appServer.sendConnectionRequest(connectionKey, 'mcp/list', {}, undefined, { connectionId })
      .then((result) => {
        if (current()) setMcpServers((result.servers ?? []) as McpServerConfigWire[])
      })
      .catch((error: unknown) => {
        if (current()) setMcpError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (current()) setMcpLoading(false)
      })

    void listMcpManagementStatuses(scope)
      .catch(() => [])
      .then((statuses) => {
        if (current()) useMcpStore.getState().setStatuses(statuses as McpServerStatusWire[])
      })
    return () => { cancelled = true }
  }, [enabled, status, connectionKey, connectionId, catalogRevision])

  return { mcpStatuses, mcpStartupStats, mcpServers, mcpLoading, mcpError, reloadMcpServers }
}
