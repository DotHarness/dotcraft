export const BROWSER_FAMILIES = ['chrome', 'edge'] as const

export type BrowserFamily = (typeof BROWSER_FAMILIES)[number]

export function isBrowserFamily(value: unknown): value is BrowserFamily {
  return typeof value === 'string' && (BROWSER_FAMILIES as readonly string[]).includes(value)
}

/** Browsers whose composer mention is turned off. A browser absent from the map shows its mention. */
export type BrowserMentionSettings = Partial<Record<BrowserFamily, false>>

export function normalizeBrowserMentions(value: unknown): BrowserMentionSettings | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const off = BROWSER_FAMILIES.filter((family) => (value as Record<string, unknown>)[family] === false)
  return off.length > 0 ? Object.fromEntries(off.map((family) => [family, false])) as BrowserMentionSettings : undefined
}

export type BrowserSetupCode =
  | 'browserInstalled'
  | 'browserMissing'
  | 'browserRunning'
  | 'browserNotRunning'
  | 'extensionReady'
  | 'extensionMissing'
  | 'extensionDisabled'
  | 'nativeHostReady'
  | 'nativeHostMissing'
  | 'nativeHostNeedsRepair'
  | 'backendConnected'
  | 'backendDisconnected'

export type BrowserSetupAction = 'installBrowser' | 'openBrowser' | 'openExtensions' | 'repairNativeHost' | 'clickExtensionRefresh'

export interface BrowserSetupCheck {
  ok: boolean
  code: BrowserSetupCode
  message: string
  action?: BrowserSetupAction
  safeDetails?: Record<string, string | number | boolean>
}

export interface BrowserSetupStatus {
  installed: BrowserSetupCheck
  running: BrowserSetupCheck
  extension: BrowserSetupCheck
  nativeHost: BrowserSetupCheck
  backend: BrowserSetupCheck
}

/** Keyed by family: the requested family, or every installed family when none was requested. */
export type BrowserSetupResult = Partial<Record<BrowserFamily, BrowserSetupStatus>>

export interface BrowserSetupRequest {
  browser?: BrowserFamily
}

export type BrowserOpenPage = 'extensions' | 'install'

export interface BrowserOpenRequest {
  browser: BrowserFamily
  /** Opens the family's store listing (`install`) or extension management page (`extensions`) instead of `url`. */
  page?: BrowserOpenPage
  url?: string
}

export interface BrowserNativeHostRequest {
  browser: BrowserFamily
}
