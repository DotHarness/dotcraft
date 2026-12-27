import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppSettings } from '../settings'

const BROWSER_PLUGIN_ID = 'browser'
const BUNDLED_MARKETPLACE = 'dotcraft-bundled'
const BUNDLED_BROWSER_KEY = `${BROWSER_PLUGIN_ID}@${BUNDLED_MARKETPLACE}`

export interface PluginListEntry {
  id?: string
  key?: string
  enabled?: boolean
  installed?: boolean
  installable?: boolean
}

interface SettingsHost {
  settings: AppSettings
  persist(settings: AppSettings): void
}

function isPlugin(plugin: PluginListEntry, id: string): boolean {
  return typeof plugin.id === 'string' && plugin.id.trim().toLowerCase() === id
}

export async function shouldInstallDefaultBrowserPlugin(
  plugins: readonly PluginListEntry[],
  getSettings: () => AppSettings,
  workspacePath: string
): Promise<boolean> {
  if (plugins.some((plugin) => isPlugin(plugin, BROWSER_PLUGIN_ID) && plugin.installed === true)) return false
  if (!plugins.some((plugin) => plugin.key === BUNDLED_BROWSER_KEY && plugin.installable === true)) return false
  // plugin/install turns the plugin on in the requesting workspace, so it would undo this choice.
  if (await isBrowserTurnedOff(workspacePath)) return false
  return getSettings().browserPluginUninstalled !== true
}

export async function installDefaultBrowserPlugin(
  client: { sendRequest(method: string, params?: unknown): Promise<unknown> }
): Promise<void> {
  await client.sendRequest('plugin/install', { id: BROWSER_PLUGIN_ID, marketplaceName: BUNDLED_MARKETPLACE })
}

export function recordBrowserPluginUninstall(host: SettingsHost, method: string, params: unknown): void {
  if (method === 'plugin/remove' && targetsBrowserPlugin(params)) setUninstalled(host, true)
}

export function recordBrowserPluginInstall(host: SettingsHost, method: string, params: unknown): void {
  if (method === 'plugin/install' && targetsBrowserPlugin(params)) setUninstalled(host, false)
}

function setUninstalled({ settings, persist }: SettingsHost, uninstalled: boolean): void {
  if ((settings.browserPluginUninstalled === true) === uninstalled) return
  settings.browserPluginUninstalled = uninstalled || undefined
  persist(settings)
}

function targetsBrowserPlugin(params: unknown): boolean {
  return typeof params === 'object' && params !== null && isPlugin(params as PluginListEntry, BROWSER_PLUGIN_ID)
}

async function isBrowserTurnedOff(workspacePath: string): Promise<boolean> {
  let config: unknown
  try {
    config = JSON.parse((await readFile(join(workspacePath, '.craft', 'config.json'), 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return false
  }
  const disabled = property(property(config, 'plugins'), 'disabledplugins')
  return Array.isArray(disabled) && disabled.some((id) => isPlugin({ id }, BROWSER_PLUGIN_ID))
}

function property(value: unknown, name: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  return Object.entries(value).find(([key]) => key.toLowerCase() === name)?.[1]
}
