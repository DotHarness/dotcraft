import type { DesktopPluginHost } from '@dotcraft/plugin'

let activeHost: DesktopPluginHost | null = null

export function installConductorHost(host: DesktopPluginHost): () => void {
  activeHost = host
  return () => {
    if (activeHost === host) activeHost = null
  }
}

export function conductorHost(): DesktopPluginHost {
  if (!activeHost) throw new Error('Conductor Desktop extension is not active.')
  return activeHost
}
