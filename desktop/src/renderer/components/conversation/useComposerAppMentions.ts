import { useMemo, type RefObject } from 'react'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { browserFamilyOfApp, type DesktopApp } from '../../../shared/desktopApps'
import { useDesktopAppsStore } from '../../stores/desktopAppsStore'
import { findPluginEntry, usePluginStore } from '../../stores/pluginStore'
import type { RichInputAreaHandle } from './RichInputArea'

export interface AppMentionSource {
  apps: DesktopApp[]
  load: () => void
  onSelect: (app: DesktopApp) => void
}

export function useComposerAppMentions(
  richRef: RefObject<RichInputAreaHandle | null>,
  offeredBrowsers: BrowserFamily[] | undefined
): AppMentionSource | undefined {
  const pluginReady = usePluginStore((s) => {
    const plugin = findPluginEntry(s.plugins, 'computer')
    return plugin?.installed === true && plugin.enabled
  })
  const apps = useDesktopAppsStore((s) => s.apps)
  const load = useDesktopAppsStore((s) => s.refresh)

  return useMemo(() => {
    if (!pluginReady || window.api.platform !== 'win32') return undefined
    return {
      apps: apps.filter((app) => {
        const family = browserFamilyOfApp(app.id)
        return !family || !offeredBrowsers?.includes(family)
      }),
      load,
      onSelect: (app) => richRef.current?.insertAppTag(app.id, app.displayName)
    }
  }, [apps, load, offeredBrowsers, pluginReady, richRef])
}
