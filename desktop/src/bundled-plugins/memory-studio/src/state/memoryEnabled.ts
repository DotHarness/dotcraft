import type { DesktopPluginHost } from '@dotcraft/plugin'
import type { ConfigReadResult, JsonValue } from '@dotcraft/sdk/contracts'

let enabled = true

export function isMemoryEnabled(): boolean {
  return enabled
}

function field(value: JsonValue | undefined, key: string): JsonValue | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const match = Object.keys(value).find((candidate) => candidate.toLowerCase() === key.toLowerCase())
  return match === undefined ? undefined : value[match]
}

export function trackMemoryEnabled(host: DesktopPluginHost): () => void {
  let sequence = 0
  const refresh = (): void => {
    const current = ++sequence
    host.appServer.request('config/read', {}).then(
      (read: ConfigReadResult) => {
        if (current === sequence) enabled = field(field(read.config, 'Memory'), 'Enabled') !== false
      },
      () => {
        if (current === sequence) enabled = true
      }
    )
  }
  refresh()
  const stopConfig = host.appServer.onNotification('config/changed', (params) => {
    if ((params.regions ?? []).some((region) => region.toLowerCase().startsWith('memory'))) refresh()
  })
  let workspacePath = host.session.workspacePath
  const stopSession = host.session.onChange(() => {
    if (host.session.workspacePath === workspacePath) return
    workspacePath = host.session.workspacePath
    refresh()
  })
  return () => {
    sequence++
    stopConfig()
    stopSession()
  }
}
