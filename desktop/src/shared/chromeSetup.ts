export const BROWSER_FAMILIES = ['chrome', 'edge'] as const

export type BrowserFamily = (typeof BROWSER_FAMILIES)[number]

export function isBrowserFamily(value: unknown): value is BrowserFamily {
  return typeof value === 'string' && (BROWSER_FAMILIES as readonly string[]).includes(value)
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

export interface BrowserOpenRequest {
  browser: BrowserFamily
  /** Opens the family's extension management page at the DotCraft extension instead of `url`. */
  page?: 'extensions'
  url?: string
}

export interface BrowserNativeHostRequest {
  browser: BrowserFamily
}
