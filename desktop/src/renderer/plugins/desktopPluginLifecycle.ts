import type { DesktopPluginActivation } from '@dotcraft/plugin'

import type { AppServerConnectionSource } from '../../shared/appServerBoundary'
import { useConnectionStore } from '../stores/connectionStore'
import type { PluginEntry } from '../stores/pluginStore'
import { showToast } from '../stores/toastStore'
import { rebindLocalPluginSettings, type LocalPluginSettings } from './desktopPluginSettings'
import {
  publishDesktopPluginGeneration,
  withdrawDesktopPluginGeneration,
  type DesktopPluginGeneration
} from './desktopPluginRegistry'

import {
  callCleanup,
  createDesktopPluginHost,
  disposeDesktopPluginCleanupScope,
  installStyles,
  listPreservedExternalProjectPlugins,
  releaseAllPreservedExternalProjects,
  releasePreservedExternalProjects,
  removeStyles,
  type DesktopPluginCleanupScope
} from './desktopPluginHost'
import { requireDesktopPluginModule, validateActivation } from './desktopPluginValidation'

const REMOTE_RETRY_DELAYS_MS = [15_000, 60_000]

interface DesktopPluginTarget {
  plugin: PluginEntry
  localSettings?: LocalPluginSettings
  version: string
  revision: string
  rootPath: string
  sourceKey?: string
}

interface ActiveGeneration {
  generation: DesktopPluginGeneration
  activation: DesktopPluginActivation
  styles: HTMLLinkElement[]
  scope: DesktopPluginCleanupScope
  target: DesktopPluginTarget
}

interface PendingGeneration {
  invalidate(preserveExternalProjects?: boolean): Promise<void>
}

export interface DesktopPluginRuntimeDependencies {
  registerModule(params: {
    pluginId: string
    version: string
    revision: string
    rootPath: string
    sourceKey?: string
  }): Promise<{ entryUrl: string; styleUrls: string[] }>
  isRemoteSource?(): boolean
  onError?(pluginId: string, error: unknown): void
  onActivated?(pluginId: string): void
  removeModule(params: { pluginId: string; revision: string; sourceKey?: string }): Promise<unknown>
  importModule(url: string): Promise<unknown>
}

export class DesktopPluginRuntime {
  private readonly active = new Map<string, ActiveGeneration>()
  private readonly desired = new Map<string, DesktopPluginTarget>()
  private readonly tokens = new Map<string, number>()
  private readonly pending = new Map<string, PendingGeneration>()
  private readonly importAttempts = new Map<string, number>()
  private authoritativeSourceKey: string | undefined
  private stopped = false

  constructor(private readonly dependencies: DesktopPluginRuntimeDependencies) { }

  reconcile(plugins: readonly PluginEntry[], sourceKey?: string, localConnection?: AppServerConnectionSource): void {
    if (this.stopped) return
    this.authoritativeSourceKey = sourceKey
    const next = new Map<string, DesktopPluginTarget>()
    for (const plugin of plugins) {
      if (
        !plugin.installed
        || !plugin.enabled
        || !plugin.desktop
        || !plugin.version
        || typeof plugin.desktop.revision !== 'string'
        || !plugin.desktop.revision
      ) continue
      next.set(plugin.id.toLowerCase(), {
        plugin,
        localSettings: localConnection && { id: plugin.id.toLowerCase(), ...localConnection },
        version: plugin.version,
        revision: plugin.desktop.revision,
        sourceKey,
        rootPath: plugin.rootPath
      })
    }

    const { connectionKey: projectKey, status } = useConnectionStore.getState()
    if (!localConnection && projectKey && (status === 'connecting' || status === 'connected')) {
      for (const [pluginId, active] of this.active) {
        if (active.scope.localSettings && active.scope.ownsExternalProject?.(projectKey)) {
          next.set(pluginId, active.target)
        }
      }
    }

    const ids = new Set([...this.desired.keys(), ...next.keys()])
    for (const pluginId of ids) {
      const previous = this.desired.get(pluginId)
      const target = next.get(pluginId)
      if (sameTarget(previous, target)) {
        if (previous?.localSettings && localConnection) rebindLocalPluginSettings(previous.localSettings, localConnection)
        continue
      }
      const preserveExternalProjects = sourceKey === undefined || previous?.sourceKey !== sourceKey
      if (target) this.desired.set(pluginId, target)
      else this.desired.delete(pluginId)
      const token = (this.tokens.get(pluginId) ?? 0) + 1
      this.tokens.set(pluginId, token)
      const pendingTeardown = this.invalidatePending(pluginId, preserveExternalProjects)
      this.scheduleReplace(pluginId, target ?? null, token, pendingTeardown, preserveExternalProjects)
    }
    if (sourceKey !== undefined) {
      for (const entry of listPreservedExternalProjectPlugins()) {
        if (entry.sourceKey === sourceKey && !next.has(entry.pluginKey)) {
          releasePreservedExternalProjects(entry.pluginId, entry.sourceKey)
        }
      }
    }
  }

  prepareForWorkspaceChange(): void {
    if (this.stopped) return
    for (const pluginId of this.desired.keys()) {
      this.tokens.set(pluginId, (this.tokens.get(pluginId) ?? 0) + 1)
      void this.invalidatePending(pluginId)
      const active = this.active.get(pluginId)
      if (active) this.desired.set(pluginId, active.target)
      else this.desired.delete(pluginId)
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.desired.clear()
    for (const pluginId of new Set([...this.tokens.keys(), ...this.active.keys()])) {
      this.tokens.set(pluginId, (this.tokens.get(pluginId) ?? 0) + 1)
    }
    await Promise.all([
      ...[...this.pending.keys()].map((pluginId) => this.invalidatePending(pluginId)),
      ...[...this.active.keys()].map((pluginId) => this.deactivate(pluginId))
    ])
    releaseAllPreservedExternalProjects()
  }

  private scheduleReplace(
    pluginId: string,
    target: DesktopPluginTarget | null,
    token: number,
    pendingTeardown: Promise<void>,
    preserveExternalProjects: boolean
  ): void {
    void this.replace(pluginId, target, token, pendingTeardown, preserveExternalProjects)
  }

  private async replace(
    pluginId: string,
    target: DesktopPluginTarget | null,
    token: number,
    pendingTeardown: Promise<void>,
    preserveExternalProjects: boolean,
    attempt = 0
  ): Promise<void> {
    await pendingTeardown
    if (!this.current(pluginId, token, target)) return
    await this.deactivate(pluginId, preserveExternalProjects)
    if (!this.current(pluginId, token, target) || !target) return

    const plugin = target.plugin
    const remote = !target.localSettings && this.dependencies.isRemoteSource?.() === true
    let loaded = false
    let routeRegistered = false
    let styles: HTMLLinkElement[] = []
    let activation: DesktopPluginActivation | null = null
    let published = false
    const scope: DesktopPluginCleanupScope = {
      active: true, cleanups: new Set(), sourceKey: target.sourceKey, localSettings: target.localSettings
    }
    let pending: PendingGeneration | null = null
    let activeImportEntryUrl: string | null = null
    let activeImportAttempt = 0
    let attemptBumped = false
    const bumpImportAttempt = (): void => {
      if (!activeImportEntryUrl || attemptBumped) return
      attemptBumped = true
      const nextAttempt = activeImportAttempt + 1
      if ((this.importAttempts.get(activeImportEntryUrl) ?? 0) < nextAttempt) {
        this.importAttempts.set(activeImportEntryUrl, nextAttempt)
      }
    }
    try {
      const routePromise = this.dependencies.registerModule({
        pluginId,
        version: plugin.version!,
        revision: target.revision,
        rootPath: plugin.rootPath,
        sourceKey: target.sourceKey
      }).then((route) => {
        routeRegistered = true
        return route
      })

      let invalidation: Promise<void> | null = null
      pending = {
        invalidate: (preserve = false) => {
          bumpImportAttempt()
          if (preserve) scope.preserveExternalProjects = true
          disposeDesktopPluginCleanupScope(scope)
          invalidation ??= routePromise.then(async () => {
            if (!routeRegistered) return
            routeRegistered = false
            await this.removeModule(pluginId, target.revision, target.sourceKey)
          }, () => { })
          return invalidation
        }
      }
      this.pending.set(pluginId, pending)

      const route = await routePromise
      loaded = true
      if (!this.current(pluginId, token, target)) return

      const host = createDesktopPluginHost(plugin, pluginId, target.revision, scope)
      activeImportEntryUrl = route.entryUrl
      activeImportAttempt = this.importAttempts.get(route.entryUrl) ?? 0
      const imported = await this.dependencies.importModule(withPluginModuleAttempt(route.entryUrl, activeImportAttempt))
      if (!this.current(pluginId, token, target)) return
      const module = requireDesktopPluginModule(imported)
      activation = (await module.activate(host)) ?? {}
      const generation = validateActivation(pluginId, target.version, target.revision, host, activation)
      if (!this.current(pluginId, token, target)) return

      styles = installStyles(pluginId, target.revision, route.styleUrls)
      publishDesktopPluginGeneration(generation)
      if (this.pending.get(pluginId) === pending) this.pending.delete(pluginId)
      this.active.set(pluginId, { generation, activation, styles, scope, target })
      published = true
      activeImportEntryUrl = null
      activation = null
      styles = []
      routeRegistered = false
      this.dependencies.onActivated?.(pluginId)
    } catch (error) {
      if (this.current(pluginId, token, target)) {
        console.error(`Desktop extension '${pluginId}' activation failed:`, error)
        this.dependencies.onError?.(pluginId, error)
        if (!remote) {
          showToast({
            message: error instanceof Error ? error.message : String(error),
            type: 'error'
          })
        }
      }
    } finally {
      if (!published) {
        if (activation?.dispose) void callCleanup(activation.dispose)
        disposeDesktopPluginCleanupScope(scope)
        if (!scope.preserveExternalProjects) releasePreservedExternalProjects(pluginId, target.sourceKey)
        removeStyles(styles)
        if (pending) await pending.invalidate()
        else if (routeRegistered) {
          routeRegistered = false
          await this.removeModule(pluginId, target.revision, target.sourceKey)
        }
      }
      if (pending && this.pending.get(pluginId) === pending) this.pending.delete(pluginId)
    }
    if (remote && !loaded && attempt < REMOTE_RETRY_DELAYS_MS.length) {
      setTimeout(() => {
        if (!this.current(pluginId, token, target)) return
        void this.replace(pluginId, target, token, Promise.resolve(), preserveExternalProjects, attempt + 1)
      }, REMOTE_RETRY_DELAYS_MS[attempt])
    }
  }

  private async deactivate(pluginId: string, preserveExternalProjects = false): Promise<void> {
    const active = this.active.get(pluginId)
    if (!active) return
    this.active.delete(pluginId)
    withdrawDesktopPluginGeneration(pluginId)
    const shouldPreserve = preserveExternalProjects
      && (active.target.sourceKey === undefined || this.authoritativeSourceKey !== active.target.sourceKey)
    if (shouldPreserve) {
      active.scope.preserveExternalProjects = true
    }
    if (active.activation.dispose) void callCleanup(active.activation.dispose)
    disposeDesktopPluginCleanupScope(active.scope)
    if (!shouldPreserve) releasePreservedExternalProjects(pluginId, active.target.sourceKey)
    removeStyles(active.styles)
    await this.removeModule(pluginId, active.generation.revision, active.target.sourceKey)
  }

  private invalidatePending(pluginId: string, preserveExternalProjects = false): Promise<void> {
    const pending = this.pending.get(pluginId)
    if (!pending) return Promise.resolve()
    const teardown = pending.invalidate(preserveExternalProjects)
    void teardown.then(() => {
      if (this.pending.get(pluginId) === pending) this.pending.delete(pluginId)
    })
    return teardown
  }

  private async removeModule(pluginId: string, revision: string, sourceKey?: string): Promise<void> {
    await this.dependencies.removeModule({ pluginId, revision, ...(sourceKey ? { sourceKey } : {}) }).catch((error: unknown) => {
      console.error(`Desktop extension '${pluginId}' module cleanup failed:`, error)
    })
  }

  private current(pluginId: string, token: number, target: DesktopPluginTarget | null): boolean {
    return !this.stopped
      && this.tokens.get(pluginId) === token
      && sameTarget(this.desired.get(pluginId), target ?? undefined)
  }
}

function withPluginModuleAttempt(entryUrl: string, attempt: number): string {
  if (attempt <= 0) return entryUrl
  if (entryUrl.startsWith('dotcraft-plugin://')) {
    const parsed = new URL(entryUrl)
    const segments = parsed.pathname.split('/').filter(Boolean)
    const revisionIndex = segments[0] === 'source' ? 2 : 0
    if (segments.length > revisionIndex + 1 && /^[0-9a-f]{64}$/.test(segments[revisionIndex])) {
      segments.splice(revisionIndex, 0, 'attempt', String(attempt))
      parsed.pathname = `/${segments.join('/')}`
      return parsed.toString()
    }
  }
  return `${entryUrl}${entryUrl.includes('?') ? '&' : '?'}attempt=${attempt}`
}

function sameTarget(
  left: DesktopPluginTarget | undefined,
  right: DesktopPluginTarget | undefined
): boolean {
  return left?.version === right?.version
    && left?.revision === right?.revision
    && left?.rootPath === right?.rootPath
    && left?.sourceKey === right?.sourceKey
}
