import { app } from 'electron'
import { execFile } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { probeExtensionBackends } from './browserUseExtensionBackends'
import { browserSetupStatus, installedBrowserFamilies } from './browserSetupChecks'
import {
  BROWSER_FAMILIES,
  isBrowserFamily,
  type BrowserFamily,
  type BrowserNativeHostRequest,
  type BrowserOpenRequest,
  type BrowserSetupRequest,
  type BrowserSetupResult
} from '../shared/chromeSetup'

interface BrowserDescriptor {
  displayName: string
  extensionsUrl: string
  linux: { commands: string[] }
}

interface ExtensionStoreEntry {
  extensionId?: unknown
  storeUrl?: unknown
}

interface ExtensionMetadata {
  extensionId?: unknown
  stores?: Partial<Record<BrowserFamily, ExtensionStoreEntry>>
}

export function resolveBundledBrowserPluginRoot(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'plugins', 'dotcraft-bundled', 'plugins', 'browser')
  }
  return join(app.getAppPath(), 'resources', 'plugins', 'dotcraft-bundled', 'plugins', 'browser')
}

export function resolveBrowserPluginRoot(workspacePath?: string): string {
  const workspace = workspacePath?.trim()
  if (workspace) {
    const installed = join(workspace, '.craft', 'plugins', 'browser')
    if (existsSync(installed)) return installed

    const userInstalled = join(homedir(), '.craft', 'plugins', 'browser')
    if (existsSync(userInstalled)) return userInstalled

    const bundled = resolveBundledBrowserPluginRoot()
    if (existsSync(bundled)) return bundled

    return installed
  }

  return resolveBundledBrowserPluginRoot()
}

function chromeScriptPath(workspacePath: string | undefined, scriptName: string): string {
  return join(resolveBrowserPluginRoot(workspacePath), 'scripts', scriptName)
}

function readBrowserDescriptor(workspacePath: string | undefined, browser: BrowserFamily): BrowserDescriptor {
  const descriptors = JSON.parse(readFileSync(chromeScriptPath(workspacePath, 'browsers.json'), 'utf8')) as Record<BrowserFamily, BrowserDescriptor>
  return descriptors[browser]
}

function normalizeExtensionId(value: unknown): string | null {
  const extensionId = typeof value === 'string' ? value.trim() : ''
  return /^[a-p]{32}$/i.test(extensionId) ? extensionId : null
}

function readExtensionMetadata(workspacePath?: string): ExtensionMetadata | null {
  try {
    return JSON.parse(readFileSync(chromeScriptPath(workspacePath, 'extension-id.json'), 'utf8')) as ExtensionMetadata
  } catch {
    return null
  }
}

function readExtensionId(workspacePath: string | undefined, browser: BrowserFamily): string | null {
  const metadata = readExtensionMetadata(workspacePath)
  return normalizeExtensionId(metadata?.stores?.[browser]?.extensionId) ?? normalizeExtensionId(metadata?.extensionId)
}

function readExtensionStoreUrl(workspacePath: string | undefined, browser: BrowserFamily): string | null {
  const raw = readExtensionMetadata(workspacePath)?.stores?.[browser]?.storeUrl
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed && /^https:\/\//i.test(trimmed) ? trimmed : null
}

function extensionManagementUrl(workspacePath: string | undefined, browser: BrowserFamily): string {
  const { extensionsUrl } = readBrowserDescriptor(workspacePath, browser)
  const extensionId = readExtensionId(workspacePath, browser)
  return extensionId ? `${extensionsUrl}/?id=${encodeURIComponent(extensionId)}` : extensionsUrl
}

function extensionInstallUrl(workspacePath: string | undefined, browser: BrowserFamily): string {
  const storeUrl = readExtensionStoreUrl(workspacePath, browser)
  if (storeUrl) return storeUrl
  return readBrowserDescriptor(workspacePath, browser).extensionsUrl
}

function resolveNodeRuntime(): { command: string; env: NodeJS.ProcessEnv } {
  if (app.isPackaged) {
    return {
      command: process.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    }
  }
  return { command: 'node', env: { ...process.env } }
}

export function runChromeSetupScript(
  workspacePath: string | undefined,
  scriptName: string,
  args: string[]
): Promise<unknown> {
  return new Promise((resolve) => {
    const scriptPath = chromeScriptPath(workspacePath, scriptName)
    if (!existsSync(scriptPath)) {
      resolve({ ok: false, script: scriptPath, error: 'Script not found.' })
      return
    }

    const runtime = resolveNodeRuntime()
    execFile(runtime.command, [scriptPath, ...args], { timeout: 10_000, env: runtime.env }, (error, stdout, stderr) => {
      const text = String(stdout || '').trim()
      let parsed: unknown = text
      if (text) {
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = text
        }
      }
      if (error) {
        resolve({
          ok: false,
          script: scriptPath,
          error: error.message,
          stderr: String(stderr || '').trim(),
          result: parsed
        })
        return
      }
      resolve(parsed || { ok: true, script: scriptPath })
    })
  })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function requireBrowserFamily(value: unknown): BrowserFamily {
  if (isBrowserFamily(value)) return value
  throw new Error(`Unsupported browser: ${String(value)}. Use ${BROWSER_FAMILIES.join(' or ')}.`)
}

export function parseBrowserSetupRequest(value: unknown): BrowserSetupRequest {
  if (value == null) return {}
  const record = asRecord(value)
  if (!record) throw new Error('Expected { browser } with browser set to chrome or edge.')
  return record.browser === undefined ? {} : { browser: requireBrowserFamily(record.browser) }
}

export function parseBrowserOpenRequest(value: unknown): BrowserOpenRequest {
  const record = asRecord(value)
  const page = record?.page === 'extensions' || record?.page === 'install' ? record.page : undefined
  return {
    browser: requireBrowserFamily(record?.browser),
    ...(page ? { page } : {}),
    ...(typeof record?.url === 'string' ? { url: record.url } : {})
  }
}

export function parseBrowserNativeHostRequest(value: unknown): BrowserNativeHostRequest {
  return { browser: requireBrowserFamily(asRecord(value)?.browser) }
}

export async function checkBrowserSetup(workspacePath: string | undefined, browser?: BrowserFamily): Promise<BrowserSetupResult> {
  const [installedRaw, backends] = await Promise.all([
    runChromeSetupScript(workspacePath, 'installed-browsers.js', ['--json']),
    probeExtensionBackends()
  ])
  const installed = installedBrowserFamilies(installedRaw)
  const families = browser ? [browser] : BROWSER_FAMILIES.filter((family) => installed.has(family))
  const entries = await Promise.all(families.map(async (family) => {
    const args = ['--browser', family, '--json']
    const [extension, nativeHost, running] = await Promise.all([
      runChromeSetupScript(workspacePath, 'check-extension-installed.js', args),
      runChromeSetupScript(workspacePath, 'check-native-host-manifest.js', args),
      runChromeSetupScript(workspacePath, 'chrome-is-running.js', args)
    ])
    const { displayName } = readBrowserDescriptor(workspacePath, family)
    const scripts = { installed: installed.has(family), extension, nativeHost, running }
    return [family, browserSetupStatus(family, displayName, scripts, backends)] as const
  }))
  return Object.fromEntries(entries)
}

/** The system reports an application name on Windows and macOS, and a desktop entry such as `google-chrome.desktop` on Linux. */
export function defaultBrowserFamily(workspacePath: string | undefined): BrowserFamily | null {
  const name = app.getApplicationNameForProtocol('https://').trim().replace(/\.(?:app|desktop)$/i, '').toLowerCase()
  if (!name) return null
  return BROWSER_FAMILIES.find((family) => {
    const { displayName, linux } = readBrowserDescriptor(workspacePath, family)
    return [displayName, ...linux.commands].some((candidate) => candidate.toLowerCase() === name)
  }) ?? null
}

export async function installBrowserNativeHost(workspacePath: string | undefined, request: BrowserNativeHostRequest): Promise<unknown> {
  return runChromeSetupScript(workspacePath, 'installManifest.mjs', ['--browser', request.browser])
}

export async function openBrowserWindow(workspacePath: string | undefined, request: BrowserOpenRequest): Promise<unknown> {
  const url = request.page === 'install'
    ? extensionInstallUrl(workspacePath, request.browser)
    : request.page === 'extensions'
      ? extensionManagementUrl(workspacePath, request.browser)
      : normalizeOpenUrl(request.url)
  return runChromeSetupScript(workspacePath, 'open-chrome-window.js', ['--browser', request.browser, '--json', url])
}

function normalizeOpenUrl(value?: string): string {
  const trimmed = value?.trim()
  return trimmed && /^https?:\/\//i.test(trimmed) ? trimmed : 'about:blank'
}
