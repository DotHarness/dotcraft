import type { BrowserFamily, BrowserSetupCheck, BrowserSetupCode, BrowserSetupStatus } from '../shared/chromeSetup'
import type { ExtensionBackendProbe } from './browserUseExtensionBackends'

export interface BrowserSetupScriptResults {
  installed: boolean
  running: unknown
  extension: unknown
  nativeHost: unknown
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/** Setup scripts exit non-zero on a failed check, so the runner nests their JSON under `result`. */
function scriptPayload(value: unknown): Record<string, unknown> | null {
  const record = asRecord(value)
  return asRecord(record?.result) ?? record
}

function details(record: Record<string, unknown> | null, keys: string[]): BrowserSetupCheck['safeDetails'] {
  const picked: Record<string, string | number | boolean> = {}
  for (const key of keys) {
    const value = record?.[key]
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) picked[key] = value
  }
  return Object.keys(picked).length > 0 ? picked : undefined
}

function check(ok: boolean, code: BrowserSetupCode, message: string, action: BrowserSetupCheck['action'], safeDetails?: BrowserSetupCheck['safeDetails']): BrowserSetupCheck {
  return {
    ok,
    code,
    message,
    ...(ok ? {} : { action }),
    ...(safeDetails ? { safeDetails } : {})
  }
}

export function installedBrowserFamilies(value: unknown): Set<string> {
  const browsers = scriptPayload(value)?.browsers
  return new Set(Array.isArray(browsers) ? browsers.flatMap((entry) => {
    const family = asRecord(entry)?.family
    return typeof family === 'string' ? [family] : []
  }) : [])
}

function extensionCheck(name: string, value: unknown): BrowserSetupCheck {
  const record = scriptPayload(value)
  if (record?.ok === true) return check(true, 'extensionReady', 'DotCraft extension is ready.', undefined)
  return record?.installed === true
    ? check(false, 'extensionDisabled', `DotCraft extension is disabled in ${name}.`, 'openExtensions')
    : check(false, 'extensionMissing', `DotCraft extension is not installed in ${name}.`, 'openExtensions')
}

function nativeHostCheck(family: BrowserFamily, value: unknown): BrowserSetupCheck {
  const record = asRecord(asRecord(scriptPayload(value)?.browsers)?.[family])
  const ok = record?.ok === true
  const code: BrowserSetupCode = ok ? 'nativeHostReady' : record?.code === 'nativeHostNeedsRepair' ? 'nativeHostNeedsRepair' : 'nativeHostMissing'
  const message = code === 'nativeHostReady'
    ? 'Native host is installed.'
    : code === 'nativeHostNeedsRepair' ? 'Native host needs repair.' : 'Native host is not installed.'
  return check(ok, code, message, 'repairNativeHost', details(record, ['registered', 'exists', 'hostExists', 'wrapperValid']))
}

export function browserSetupStatus(
  family: BrowserFamily,
  name: string,
  scripts: BrowserSetupScriptResults,
  backends: ExtensionBackendProbe
): BrowserSetupStatus {
  const running = scriptPayload(scripts.running)
  const connected = backends.families.includes(family)
  return {
    installed: scripts.installed
      ? check(true, 'browserInstalled', `${name} is installed.`, undefined)
      : check(false, 'browserMissing', `${name} was not found.`, 'installBrowser'),
    running: running?.ok === true
      ? check(true, 'browserRunning', `${name} is running.`, undefined, details(running, ['processCount']))
      : check(false, 'browserNotRunning', `${name} is not running.`, 'openBrowser', details(running, ['processCount'])),
    extension: extensionCheck(name, scripts.extension),
    nativeHost: nativeHostCheck(family, scripts.nativeHost),
    backend: connected
      ? check(true, 'backendConnected', `${name} is connected.`, undefined, { candidateCount: backends.candidateCount })
      : check(false, 'backendDisconnected', `${name} is not connected.`, 'clickExtensionRefresh', { candidateCount: backends.candidateCount })
  }
}
