import { useEffect, useState } from 'react'

const loading = new Map<string, Promise<string | null>>()
const loaded = new Map<string, string | null>()

export function loadDesktopAppIcon(appId: string): Promise<string | null> {
  let icon = loading.get(appId)
  if (!icon) {
    icon = Promise.resolve(window.api.computerUse?.getAppIcon(appId) ?? null).catch(() => null).then((src) => {
      loaded.set(appId, src)
      return src
    })
    loading.set(appId, icon)
  }
  return icon
}

/** The icon when it has already loaded, for markup that is copied before a promise could settle. */
export function loadedDesktopAppIcon(appId: string): string | null {
  return loaded.get(appId) ?? null
}

export function useDesktopAppIcon(appId: string): string | null {
  const [icon, setIcon] = useState<{ appId: string; src: string | null } | null>(null)
  useEffect(() => {
    let current = true
    void loadDesktopAppIcon(appId).then((src) => { if (current) setIcon({ appId, src }) })
    return () => { current = false }
  }, [appId])
  return icon?.appId === appId ? icon.src : loadedDesktopAppIcon(appId)
}
