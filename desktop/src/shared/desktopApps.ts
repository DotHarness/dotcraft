import type { BrowserFamily } from './chromeSetup'

export interface DesktopApp {
  id: string
  displayName: string
  isRunning: boolean
}

const BROWSER_EXECUTABLES: Readonly<Record<string, BrowserFamily>> = { 'chrome.exe': 'chrome', 'msedge.exe': 'edge' }

export function browserFamilyOfApp(appId: string): BrowserFamily | undefined {
  return BROWSER_EXECUTABLES[appId.split('\\').at(-1)!.toLowerCase()]
}

const APP_MENTION_PREFIX = 'plugin://computer@dotcraft-bundled?'

export function appMentionPath(appId: string): string {
  return APP_MENTION_PREFIX + new URLSearchParams({ app: appId }).toString()
}

export function appIdFromMentionPath(path: string): string | null {
  return path.startsWith(APP_MENTION_PREFIX)
    ? new URLSearchParams(path.slice(APP_MENTION_PREFIX.length)).get('app')?.trim() || null
    : null
}
