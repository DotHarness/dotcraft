import {
  BROWSER_FAMILIES,
  type BrowserFamily,
  type BrowserSetupResult,
  type BrowserSetupStatus
} from '../../../../../shared/chromeSetup'
import type { useT } from '../../../../contexts/LocaleContext'
import type { StatusTone } from '../../../ui/StatusIndicator'

type Translate = ReturnType<typeof useT>

export type ChromeSetupTone = 'ok' | 'warning' | 'error' | 'muted'

export const BROWSER_NAMES: Record<BrowserFamily, { full: string; short: string }> = {
  chrome: { full: 'Google Chrome', short: 'Chrome' },
  edge: { full: 'Microsoft Edge', short: 'Edge' }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function setupResultOk(value: unknown): boolean {
  return asRecord(value)?.ok === true
}

export function setupResultText(value: unknown, key: string): string {
  const candidate = asRecord(value)?.[key]
  return typeof candidate === 'string' ? candidate : ''
}

export function installedBrowsers(result: BrowserSetupResult | null): Array<[BrowserFamily, BrowserSetupStatus]> {
  return BROWSER_FAMILIES.flatMap((family) => {
    const status = result?.[family]
    return status ? [[family, status] as [BrowserFamily, BrowserSetupStatus]] : []
  })
}

export function browserSetupSummary(status: BrowserSetupStatus, t: Translate): { label: string; tone: ChromeSetupTone } {
  if (!status.installed.ok) return { label: t('settings.chrome.status.browserMissing'), tone: 'error' }
  if (!status.extension.ok) return { label: t('settings.chrome.status.extensionMissing'), tone: 'error' }
  if (!status.nativeHost.ok) return { label: t('settings.chrome.status.nativeHostMissing'), tone: 'warning' }
  if (!status.running.ok) return { label: t('settings.chrome.status.notRunning'), tone: 'warning' }
  if (!status.backend.ok) return { label: t('settings.chrome.status.backendDisconnected'), tone: 'warning' }
  return { label: t('settings.chrome.status.connected'), tone: 'ok' }
}

export function chromeStatusTone(tone: ChromeSetupTone): StatusTone {
  if (tone === 'ok') return 'success'
  if (tone === 'muted') return 'neutral'
  return tone
}

export function nativeHostActionLabel(status: BrowserSetupStatus, t: Translate): string {
  const details = status.nativeHost.safeDetails
  if (!status.nativeHost.ok && details?.exists === false && details?.hostExists === false) {
    return t('settings.chrome.installHost')
  }
  return t('settings.chrome.repairHost')
}
