import { app } from 'electron'
import * as path from 'path'
import type { PluginDesktopReadResult, PluginListResult } from '@dotcraft/sdk/contracts'
import type { DesktopAppServerClient } from './DesktopAppServerClient'
import type { IpcHandlerCallbacks } from './ipcBridge'
import type { WindowIpcMain } from './windowIpc'
import type { DesktopPluginHttpRequest, DesktopPluginHttpResponse } from '@dotcraft/plugin'
import type { DesktopPluginCatalog } from '../shared/desktopPluginSource'
import { isLoopbackHostname } from '../shared/externalProjects'
import { DesktopPluginArtifactCache } from './desktopPluginArtifactCache'
import { DesktopPluginModules } from './desktopPluginModules'

const channels = {
  context: 'desktop-plugin:context',
  setTrusted: 'desktop-plugin:set-trusted',
  registerModule: 'desktop-plugin:register-module',
  removeModule: 'desktop-plugin:remove-module',
  fetch: 'desktop-plugin:fetch'
}

const MAX_PLUGIN_HTTP_BODY_BYTES = 4 * 1024 * 1024
const DEFAULT_PLUGIN_HTTP_TIMEOUT_MS = 15_000
const MAX_PLUGIN_HTTP_TIMEOUT_MS = 60_000
const ARTIFACT_CHUNK_TIMEOUT_MS = 180_000

export function validatePluginHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) throw new Error('Request URL is required.')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Request URL is invalid.')
  }
  if (parsed.protocol === 'https:') return parsed
  if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) return parsed
  throw new Error('Plugin HTTP requests must use https:// (or http:// for loopback hosts).')
}

async function performPluginHttpFetch(request: DesktopPluginHttpRequest): Promise<DesktopPluginHttpResponse> {
  const url = validatePluginHttpUrl(request?.url ?? '')
  const method = (request.method?.trim() || 'GET').toUpperCase()
  if (!/^[A-Z]+$/.test(method)) throw new Error(`Unsupported HTTP method '${method}'.`)
  const headers: Record<string, string> = {}
  if (request.headers && typeof request.headers === 'object') {
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers[key] = value
    }
  }
  const timeoutMs = typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)
    ? Math.min(MAX_PLUGIN_HTTP_TIMEOUT_MS, Math.max(1_000, Math.round(request.timeoutMs)))
    : DEFAULT_PLUGIN_HTTP_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await globalThis.fetch(url.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
      signal: controller.signal
    })
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > MAX_PLUGIN_HTTP_BODY_BYTES) {
      throw new Error('Plugin HTTP response exceeded the 4 MB size limit.')
    }
    const responseHeaders: Record<string, string> = {}
    response.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value
    })
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      body: buffer.toString('utf8')
    }
  } finally {
    clearTimeout(timer)
  }
}

interface WindowPluginBinding {
  getClient: () => DesktopAppServerClient | null
  callbacks: IpcHandlerCallbacks
  workspacePath: string
  ipc: WindowIpcMain
  modules: DesktopPluginModules
}

const windows = new Map<number, WindowPluginBinding>()

export function registerDesktopPluginModuleIpc(
  getClient: () => DesktopAppServerClient | null,
  callbacks: IpcHandlerCallbacks,
  workspacePath: string,
  ipc: WindowIpcMain,
  ownerId: number
): void {
  let binding = windows.get(ownerId)
  if (binding) {
    removeHandlers(binding.ipc)
    const remote = callbacks.getWorkspaceStatus().remote
    binding.modules.prepareConnectionChange(
      !!remote || callbacks.getSettings().connectionMode === 'remote',
      remote?.source === 'plugin' ? remote.projectId : undefined
    )
    Object.assign(binding, { getClient, callbacks, workspacePath, ipc })
  } else {
    binding = { getClient, callbacks, workspacePath, ipc, modules: undefined! }
    const current = binding
    binding.modules = new DesktopPluginModules({
      ownerId,
      connection() {
        const { getClient, callbacks, workspacePath } = current
        const client = getClient()
        if (!client) throw new Error('AppServer is not connected.')
        const settings = callbacks.getSettings()
        const workspace = callbacks.getWorkspaceStatus()
        const remote = !!workspace.remote || settings.connectionMode === 'remote'
        const metadata = workspace.remote
        let source = metadata?.projectId ?? 'local'
        if (remote && !metadata?.projectId) {
          const url = new URL(settings.remote?.url ?? '')
          url.username = ''
          url.password = ''
          url.search = ''
          url.hash = ''
          source = url.toString()
        }
        return {
          identity: client,
          connectionId: client.connectionId,
          remote,
          source,
          workspacePath,
          supported: callbacks.getConnectionStatus().capabilities?.desktopPluginArtifacts === true,
          list: () => client.sendRequest<PluginListResult>('plugin/list', { includeDisabled: true }),
          read: (params) => client.sendRequest<PluginDesktopReadResult>('plugin/desktop/read', params, ARTIFACT_CHUNK_TIMEOUT_MS)
        }
      },
      cache: new DesktopPluginArtifactCache(path.join(app.getPath('userData'), 'desktop-plugin-cache')),
      grants: () => {
        const grants = current.callbacks.getSettings().remoteDesktopPluginGrants
        return Array.isArray(grants)
          ? grants.filter((key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key))
          : []
      },
      saveGrants: async (grants) => {
        const { callbacks } = current
        await callbacks.updateSettings({ remoteDesktopPluginGrants: grants })
      }
    })
    windows.set(ownerId, binding)
  }
  const manager = binding.modules
  ipc.handle(channels.context, (_event, catalog?: DesktopPluginCatalog) => manager.context(catalog))
  ipc.handle(channels.setTrusted, (_event, params: { sourceKey: string; trusted: boolean }) =>
    manager.setTrusted(params.sourceKey, params.trusted)
  )
  ipc.handle(channels.registerModule, (_event, params) => manager.register(params))
  ipc.handle(channels.removeModule, async (_event, params) => {
    await manager.remove(params)
    return { ok: true }
  })
  ipc.handle(channels.fetch, (_event, request: DesktopPluginHttpRequest) => performPluginHttpFetch(request))
}

export function unregisterDesktopPluginModuleIpc(preserveModules: boolean | undefined, ownerId: number): void {
  const binding = windows.get(ownerId)
  if (!binding) return
  removeHandlers(binding.ipc)
  if (preserveModules) binding.modules.prepareConnectionChange()
  else {
    binding.modules.dispose()
    windows.delete(ownerId)
  }
}

function removeHandlers(ipc: WindowIpcMain): void {
  for (const channel of Object.values(channels)) ipc.removeHandler(channel)
}
