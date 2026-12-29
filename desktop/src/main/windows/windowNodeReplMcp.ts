import {
  nodeReplMcpServer,
  type NodeReplMcpRouteRegistration,
  type NodeReplMcpSurface
} from '../repl/nodeReplMcpServer'
import {
  registerClientAdditionalMcpProvider,
  unregisterClientAdditionalMcpProvider,
  type AdditionalMcpServerConfig
} from '../repl/nodeReplMcpBindings'
import {
  installDefaultBrowserPlugin,
  shouldInstallDefaultBrowserPlugin,
  type PluginListEntry
} from '../plugins/defaultBrowserPlugin'
import { hasReplacedTokenHudPlugin, removeReplacedTokenHudPlugin } from '../plugins/replacedTokenHudPlugin'
import type { DesktopWindowRuntime } from './windowRuntime'
import type { WorkspaceConnectionEntry } from './windowTypes'

interface WorkspaceNodeReplState {
  enabledPlugins: Set<NodeReplMcpSurface>
  registration: NodeReplMcpRouteRegistration | null
  revision: number
  syncPromise: Promise<void> | null
  hasSynced: boolean
  browserInstallTried: boolean
  tokenHudRemovalTried: boolean
  disposed: boolean
}

const NODE_REPL_PLUGINS: ReadonlySet<NodeReplMcpSurface> = new Set(['browser', 'computer'])

const states = new WeakMap<WorkspaceConnectionEntry['client'], WorkspaceNodeReplState>()

export function isCurrentWorkspaceRequestSource(ctx: DesktopWindowRuntime, entry: WorkspaceConnectionEntry): boolean {
  return !ctx.runtimeIsStopping() && entry.connected && !entry.client.isDisposed
    && ctx.workspaceConnections.get(entry.key) === entry
    && ctx.mainWindow != null && !ctx.mainWindow.isDestroyed()
}

export function ownsWorkspaceNodeReplThread(entry: WorkspaceConnectionEntry, threadId: string): boolean {
  const routeId = states.get(entry.client)?.registration?.routeId
  return routeId != null && nodeReplMcpServer.ownsThread(routeId, threadId)
}

export function hasPendingWorkspaceComputerUseApproval(entry: WorkspaceConnectionEntry, threadId: string): boolean {
  const routeId = states.get(entry.client)?.registration?.routeId
  return routeId != null && nodeReplMcpServer.hasPendingComputerUseApproval(routeId, threadId)
}

export function registerWorkspaceNodeReplClient(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry
): void {
  if (entry.kind === 'remote') return
  if (states.has(entry.client)) return

  const state: WorkspaceNodeReplState = {
    enabledPlugins: new Set(),
    registration: null,
    revision: 0,
    syncPromise: null,
    hasSynced: false,
    browserInstallTried: false,
    tokenHudRemovalTried: false,
    disposed: false
  }
  states.set(entry.client, state)

  const sync = (): Promise<void> => syncWorkspaceNodeReplPlugins(ctx, entry, state)

  registerClientAdditionalMcpProvider(entry.client, {
    prepare: () => {
      if (state.disposed) return undefined
      if (state.syncPromise) return state.syncPromise
      if (!state.hasSynced) return sync()
      return undefined
    },
    getServers: (): AdditionalMcpServerConfig[] | undefined => {
      if (state.disposed || !state.hasSynced) return undefined
      if (state.enabledPlugins.size === 0 || !state.registration) return []
      return [{
        name: 'node_repl',
        enabled: true,
        transport: 'streamableHttp',
        url: state.registration.url,
        headers: { Authorization: `Bearer ${state.registration.token}` }
      }]
    },
    hasBrowser: () => !state.disposed && state.enabledPlugins.has('browser'),
    getRevision: () => {
      if (state.disposed || !state.hasSynced) return ''
      const route = state.registration?.routeId ?? ''
      const plugins = [...state.enabledPlugins].sort().join(',')
      return `${state.revision}:${route}:${plugins}`
    }
  })

  const onReady = (): void => {
    void sync()
  }
  const onRetainedTurnEnded = (threadId: string, turnId: string): void => {
    const routeId = state.registration?.routeId
    if (routeId) nodeReplMcpServer.handleRetainedTurnEnded(routeId, threadId, turnId)
  }
  const onDisposed = (): void => {
    entry.client.off('ready', onReady)
    entry.client.off('reconnected', onReady)
    entry.client.off('retained-turn-ended', onRetainedTurnEnded)
    entry.client.off('close', onClose)
    entry.client.off('disposed', onDisposed)
    releaseWorkspaceNodeReplBindings(entry)
  }
  const onClose = (): void => {
    onDisposed()
    if (!entry.client.isDisposed) registerWorkspaceNodeReplClient(ctx, entry)
  }

  entry.client.on('ready', onReady)
  entry.client.on('reconnected', onReady)
  entry.client.on('retained-turn-ended', onRetainedTurnEnded)
  entry.client.on('close', onClose)
  entry.client.once('disposed', onDisposed)
}

export function releaseWorkspaceNodeReplBindings(entry: WorkspaceConnectionEntry): void {
  const state = states.get(entry.client)
  if (!state) return
  state.disposed = true
  state.registration?.dispose()
  state.registration = null
  state.enabledPlugins.clear()
  unregisterClientAdditionalMcpProvider(entry.client)
  states.delete(entry.client)
}

export function handleWorkspaceNodeReplNotification(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  method: string,
  params: unknown
): void {
  const state = states.get(entry.client)
  if (!state || state.disposed) return

  if (method === 'thread/deleted' && params && typeof params === 'object') {
    const threadId = (params as { threadId?: unknown }).threadId
    const routeId = state.registration?.routeId
    if (typeof threadId === 'string' && routeId) {
      nodeReplMcpServer.handleThreadDeleted(routeId, threadId)
    }
    return
  }

  if (method === 'plugin/snapshot/updated') {
    void syncWorkspaceNodeReplPlugins(ctx, entry, state)
  }
}

async function syncWorkspaceNodeReplPlugins(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  state: WorkspaceNodeReplState
): Promise<void> {
  if (state.disposed || entry.kind === 'remote') return
  const task = (async () => {
    try {
      let plugins = await listPlugins(entry)
      if (state.disposed) return
      if (!state.tokenHudRemovalTried && hasReplacedTokenHudPlugin(plugins)) {
        state.tokenHudRemovalTried = true
        void removeReplacedTokenHudPlugin(entry.client).catch((error) => {
          if (!state.disposed) console.warn('[desktop] failed to remove the replaced Token HUD plugin', error)
        })
      }
      if (await installMissingBrowserPlugin(ctx, entry, state, plugins)) plugins = await listPlugins(entry)
      if (state.disposed) return

      const nextEnabled = new Set<NodeReplMcpSurface>()
      for (const plugin of plugins) {
        const id = typeof plugin.id === 'string' ? plugin.id.trim().toLowerCase() : ''
        if (!NODE_REPL_PLUGINS.has(id as NodeReplMcpSurface)) continue
        if (id === 'computer' && process.platform !== 'win32') continue
        if (plugin.installed !== false && plugin.enabled === true) {
          nextEnabled.add(id as NodeReplMcpSurface)
        }
      }

      const changed = !sameStringSet(state.enabledPlugins, nextEnabled)
      state.enabledPlugins = nextEnabled

      if (nextEnabled.size > 0 && !state.registration) {
        const registration = await nodeReplMcpServer.registerWorkspace({
          workspacePath: entry.localWorkspacePath ?? entry.workspacePath,
          projectId: entry.projectId,
          getOwnerWindow: () => ctx.mainWindow,
          isActive: () => !state.disposed && isCurrentWorkspaceRequestSource(ctx, entry),
          isBrowserEnabled: () => state.enabledPlugins.has('browser'),
          isComputerEnabled: () => process.platform === 'win32' && state.enabledPlugins.has('computer'),
          defaultSurface: () => pickDefaultSurface(state.enabledPlugins),
          retainBrowserTurn: (threadId, turnId) => entry.client.retainBrowserTurn(threadId, turnId),
          releaseBrowserTurn: (threadId, turnId) => entry.client.releaseBrowserTurn(threadId, turnId)
        })
        if (state.disposed || state.registration) {
          registration.dispose()
          return
        }
        state.registration = registration
        state.revision += 1
      } else if (changed) {
        state.revision += 1
        if (state.registration) nodeReplMcpServer.notifyToolsChanged(state.registration.routeId)
      }
      state.hasSynced = true
    } catch (error) {
      if (!state.disposed) {
        console.warn('[desktop] failed to sync NodeRepl MCP plugins', error)
      }
    }
  })()
  state.syncPromise = task
  try {
    await task
  } finally {
    if (state.syncPromise === task) state.syncPromise = null
  }
}

async function listPlugins(entry: WorkspaceConnectionEntry): Promise<PluginListEntry[]> {
  const response = await entry.client.sendRequest<{ plugins?: PluginListEntry[] }>('plugin/list', { includeDisabled: true })
  return response?.plugins ?? []
}

async function installMissingBrowserPlugin(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  state: WorkspaceNodeReplState,
  plugins: readonly PluginListEntry[]
): Promise<boolean> {
  if (state.browserInstallTried) return false
  const workspacePath = entry.localWorkspacePath ?? entry.workspacePath
  if (!await shouldInstallDefaultBrowserPlugin(plugins, () => ctx.settings, workspacePath) || state.disposed) return false
  state.browserInstallTried = true
  try {
    await installDefaultBrowserPlugin(entry.client)
    return true
  } catch (error) {
    if (!state.disposed) console.warn('[desktop] failed to install the Browser plugin', error)
    return false
  }
}

function pickDefaultSurface(enabled: ReadonlySet<NodeReplMcpSurface>): NodeReplMcpSurface | undefined {
  if (enabled.size === 1) return enabled.values().next().value
  if (enabled.has('browser')) return 'browser'
  if (enabled.has('computer')) return 'computer'
  return undefined
}

function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false
  for (const item of left) {
    if (!right.has(item)) return false
  }
  return true
}
