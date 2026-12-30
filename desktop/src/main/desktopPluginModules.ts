import { DesktopPluginArtifactCache, desktopPluginSourceKey, type ArtifactReader } from './desktopPluginArtifactCache'
import {
  registerDesktopPluginModuleRoute, removeDesktopPluginModuleRoute,
  type DesktopPluginModuleRequest, type DesktopPluginModuleRoute
} from './pluginFileProtocol'
import { externalProjectId } from '../shared/externalProjects'
import type { DesktopPluginCatalog, DesktopPluginSource } from '../shared/desktopPluginSource'
import type { PluginListResult } from '@dotcraft/sdk/contracts'

export interface DesktopPluginConnection {
  identity: object
  connectionId?: string | null
  remote: boolean
  source: string
  workspacePath: string
  supported: boolean
  list(): Promise<PluginListResult>
  read: ArtifactReader
}

const localSourceKey = desktopPluginSourceKey('local', '')

export class DesktopPluginModules {
  private readonly downloads = new WeakMap<object, Promise<unknown>>()
  private disposed = false
  private epoch = 0
  private active = new Map<string, DesktopPluginModuleRequest>()
  private installed: DesktopPluginCatalog['plugins'] | null = null
  private source: DesktopPluginSource | null = null
  private connectionIdentity: object | null = null
  private connectionId: string | null | undefined

  constructor(private readonly options: {
    ownerId: number
    connection(): DesktopPluginConnection
    cache: DesktopPluginArtifactCache
    grants(): readonly string[]
    saveGrants(grants: string[]): Promise<void>
  }) {}

  async context(catalog?: DesktopPluginCatalog): Promise<DesktopPluginSource> {
    const connection = this.options.connection()
    const known = this.connectionIdentity === connection.identity && this.connectionId === connection.connectionId && this.installed
      ? this.source
      : null
    const snapshot = connection.remote && connection.supported && !known?.remote ? await connection.list() : null
    if (this.disposed || this.options.connection().identity !== connection.identity) throw new Error('Desktop extension source changed.')
    if (snapshot && !snapshot.workspacePath) throw new Error('Remote plugin workspace identity is missing.')
    const workspacePath = snapshot?.workspacePath || (known?.remote ? known.workspacePath : connection.workspacePath)
    const sourceKey = connection.remote
      ? desktopPluginSourceKey(connection.source, workspacePath)
      : localSourceKey
    const source = {
      sourceKey, workspacePath, remote: connection.remote, supported: connection.supported,
      trusted: !connection.remote || (connection.supported && this.options.grants().includes(sourceKey))
    }
    if (this.source?.sourceKey !== sourceKey || this.connectionIdentity !== connection.identity) {
      this.prepareConnectionChange(connection.remote, connection.source)
    }
    if (snapshot) this.installed = installedInterfaces(snapshot)
    else if (catalog?.sourceKey === sourceKey) this.installed = catalog.plugins
    this.source = source
    this.connectionIdentity = connection.identity
    this.connectionId = connection.connectionId
    await this.prune()
    return source
  }

  prepareConnectionChange(remote = false, projectId?: string): void {
    this.epoch++
    if (remote || this.source?.remote) {
      this.clearRoutes(request => request.sourceKey === localSourceKey
        && (!remote || !!projectId?.startsWith(externalProjectId(request.pluginId, ''))))
    }
    this.installed = null
  }

  async setTrusted(sourceKey: string, trusted: boolean): Promise<DesktopPluginSource> {
    if (typeof trusted !== 'boolean') throw new Error('Invalid Desktop extension authorization.')
    const context = await this.context()
    if (!context.remote || !context.supported || context.sourceKey !== sourceKey) throw new Error('Desktop extension source changed.')
    const grants = this.options.grants().filter(key => key !== sourceKey)
    if (trusted) grants.push(sourceKey)
    await this.options.saveGrants(grants)
    if (!trusted) {
      this.epoch++
      this.clearRoutes(request => request.sourceKey !== sourceKey)
    }
    return { ...context, trusted }
  }

  async register(request: DesktopPluginModuleRequest): Promise<DesktopPluginModuleRoute> {
    const epoch = this.epoch
    const connection = this.options.connection()
    if (connection.remote && !connection.supported) throw new Error('Remote server does not support Desktop extension artifacts.')
    const current = () => !this.disposed && this.epoch === epoch
      && this.options.connection().identity === connection.identity
      && (!connection.remote || this.options.grants().includes(request.sourceKey ?? ''))
    if (!current() || this.source?.sourceKey !== request.sourceKey) throw new Error('Desktop extension source changed or is not authorized.')
    const rootPath = connection.remote
      ? await this.options.cache.find(request.sourceKey!, request) ?? await this.download(connection, request, current)
      : request.rootPath
    if (!current()) throw new Error('Desktop extension source changed.')
    const route = await registerDesktopPluginModuleRoute({ ...request, rootPath }, {
      cached: connection.remote, ownerId: this.options.ownerId
    })
    if (!current()) {
      if (!this.active.has(routeKey(request))) {
        removeDesktopPluginModuleRoute(request.pluginId, request.revision, request.sourceKey, this.options.ownerId)
      }
      throw new Error('Desktop extension source changed.')
    }
    this.active.set(routeKey(request), request)
    await this.prune()
    return route
  }

  private download(connection: DesktopPluginConnection, request: DesktopPluginModuleRequest, current: () => boolean): Promise<string> {
    const previous = this.downloads.get(connection.identity) ?? Promise.resolve()
    const job = previous.catch(() => {}).then(() =>
      this.options.cache.prepare(request.sourceKey!, request, connection.read, current))
    this.downloads.set(connection.identity, job)
    return job
  }

  async remove(request: Pick<DesktopPluginModuleRequest, 'pluginId' | 'revision' | 'sourceKey'>): Promise<void> {
    removeDesktopPluginModuleRoute(request.pluginId, request.revision, request.sourceKey, this.options.ownerId)
    this.active.delete(routeKey(request))
    await this.prune()
  }

  dispose(): void {
    this.disposed = true
    this.epoch++
    this.clearRoutes()
  }

  private clearRoutes(keep?: (request: DesktopPluginModuleRequest) => boolean): void {
    for (const [key, request] of this.active) {
      if (keep?.(request)) continue
      removeDesktopPluginModuleRoute(request.pluginId, request.revision, request.sourceKey, this.options.ownerId)
      this.active.delete(key)
    }
  }

  private async prune(): Promise<void> {
    if (!this.source?.remote || !this.source.supported || !this.installed) return
    const keep = new Map<string, Set<string>>()
    const add = (id: string, revision: string) => {
      const revisions = keep.get(id.toLowerCase()) ?? new Set<string>()
      revisions.add(revision)
      keep.set(id.toLowerCase(), revisions)
    }
    for (const plugin of this.installed) add(plugin.id, plugin.revision)
    for (const request of this.active.values()) {
      if (request.sourceKey === this.source.sourceKey) add(request.pluginId, request.revision)
    }
    await this.options.cache.prune(this.source.sourceKey, keep).catch(error => console.error('Desktop extension cache cleanup failed:', error))
  }
}

function installedInterfaces(snapshot: PluginListResult): DesktopPluginCatalog['plugins'] {
  return (snapshot.plugins ?? []).flatMap(plugin => plugin.id && plugin.installed && plugin.desktop?.revision
    ? [{ id: plugin.id, revision: plugin.desktop.revision }]
    : [])
}

function routeKey(request: Pick<DesktopPluginModuleRequest, 'pluginId' | 'revision' | 'sourceKey'>): string {
  return `${request.sourceKey}:${request.pluginId}:${request.revision}`
}
