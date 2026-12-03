import { useEffect, useRef } from 'react'
import { useConfigStore } from '../stores/configStore'
import type { ConfigChangedPayload } from '../utils/configChanged'

interface UseSettingsWorkspaceConfigChangeEffectsArgs {
  change: ConfigChangedPayload | null
  changeSeq: number
  mcpEnabled: boolean
  reloadMcpData: () => Promise<void> | void
}

export function useSettingsWorkspaceConfigChangeEffects({
  change,
  changeSeq,
  mcpEnabled,
  reloadMcpData
}: UseSettingsWorkspaceConfigChangeEffectsArgs): void {
  const lastHandledSeqRef = useRef(changeSeq)

  useEffect(() => {
    if (change == null || changeSeq === 0 || changeSeq <= lastHandledSeqRef.current) {
      return
    }

    lastHandledSeqRef.current = changeSeq

    const changedRegions = new Set(change.regions)
    if (changedRegions.has('providers') || changedRegions.has('memory') || changedRegions.has('subagent')) {
      void useConfigStore.getState().refresh()
    }

    if (changedRegions.has('mcp') && mcpEnabled) {
      void reloadMcpData()
    }
  }, [
    change,
    changeSeq,
    mcpEnabled,
    reloadMcpData
  ])
}
