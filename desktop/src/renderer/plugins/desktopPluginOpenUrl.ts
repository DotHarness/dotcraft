import { useDesktopPluginRegistry } from './desktopPluginRegistry'

interface DesktopPluginOpenUrlListener {
  pluginId: string
  revision: string
  ordinal: number
  listener: (url: string) => boolean
}

const listeners = new Set<DesktopPluginOpenUrlListener>()
const pendingUrls: Array<{ url: string; expiresAt: number }> = []
const PENDING_URL_TTL_MS = 60_000
const MAX_PENDING_URLS = 8
let nextOrdinal = 0

export function registerDesktopPluginOpenUrlListener(
  pluginId: string,
  revision: string,
  listener: (url: string) => boolean
): () => void {
  const entry = { pluginId, revision, ordinal: nextOrdinal++, listener }
  listeners.add(entry)
  return () => { listeners.delete(entry) }
}

export function openDesktopPluginUrl(url: string): boolean {
  const generations = useDesktopPluginRegistry.getState().generations
  const active = [...listeners]
    .filter((entry) => generations.get(entry.pluginId)?.revision === entry.revision)
    .sort((left, right) => ordinalCompare(left.pluginId, right.pluginId) || left.ordinal - right.ordinal)
  for (const entry of active) {
    if (entry.listener(url)) return true
  }
  return false
}

export function dispatchDesktopPluginDeepLink(url: string): void {
  if (openDesktopPluginUrl(url)) return
  const now = Date.now()
  prunePendingUrls(now)
  pendingUrls.push({ url, expiresAt: now + PENDING_URL_TTL_MS })
  if (pendingUrls.length > MAX_PENDING_URLS) pendingUrls.shift()
}

export function flushPendingDesktopPluginUrls(): void {
  prunePendingUrls(Date.now())
  for (let i = pendingUrls.length - 1; i >= 0; i -= 1) {
    if (openDesktopPluginUrl(pendingUrls[i].url)) {
      pendingUrls.splice(i, 1)
    }
  }
}

export function clearPendingDesktopPluginUrls(): void {
  pendingUrls.length = 0
}

function prunePendingUrls(now: number): void {
  for (let i = pendingUrls.length - 1; i >= 0; i -= 1) {
    if (pendingUrls[i].expiresAt <= now) pendingUrls.splice(i, 1)
  }
}

function ordinalCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
