import type { AutomationDefinition, AutomationSchedule } from '@dotcraft/sdk/contracts'
import type { WorkflowRunClient } from '../../../stores/workflowRunCache'
import { acquireThreadClient, resolveThreadScope } from './threadClient'

export interface SummaryAutomation {
  readonly id: string
  readonly name: string
  readonly nextRunAt: string | null
  readonly status: string
  readonly paused: boolean
  readonly schedule: AutomationSchedule | null
  readonly definition: AutomationDefinition | null
}

export interface WorkspaceAutomationsHandle {
  list(threadId: string): readonly SummaryAutomation[]
  ensure(): Promise<void>
  subscribe(listener: () => void): () => void
  upsert(automation: AutomationDefinition): void
  remove(automationId: string): void
  release(): void
}

interface WorkspaceAutomationsEntry {
  readonly scope: string
  readonly map: Map<string, WorkspaceAutomationsEntry>
  readonly owned: boolean
  readonly appServer: WorkflowRunClient
  items: AutomationDefinition[]
  loaded: boolean
  inFlight: Promise<void> | null
  users: number
  disposed: boolean
  pendingUpdates: Map<string, AutomationDefinition | null>
  readonly listeners: Set<() => void>
  dispose(): void
  ensure(): Promise<void>
  upsert(automation: AutomationDefinition): void
  remove(automationId: string): void
}

const IDLE_WORKSPACE_LIMIT = 12

const caches = new WeakMap<WorkflowRunClient, Map<string, WorkspaceAutomationsEntry>>()
const activeMaps = new Set<Map<string, WorkspaceAutomationsEntry>>()

function mapFor(appServer: WorkflowRunClient): Map<string, WorkspaceAutomationsEntry> {
  let map = caches.get(appServer)
  if (!map) {
    map = new Map()
    caches.set(appServer, map)
    activeMaps.add(map)
  }
  return map
}

function touchEntry(entry: WorkspaceAutomationsEntry): void {
  if (entry.map.get(entry.scope) !== entry) return
  entry.map.delete(entry.scope)
  entry.map.set(entry.scope, entry)
}

function evictIdleWorkspaces(map: Map<string, WorkspaceAutomationsEntry>): void {
  const idle = [...map.values()].filter((entry) => entry.users === 0)
  for (const entry of idle.slice(0, Math.max(0, idle.length - IDLE_WORKSPACE_LIMIT))) {
    entry.dispose()
  }
}

function toAutomation(value: AutomationDefinition): SummaryAutomation {
  return {
    id: value.id,
    name: value.name,
    nextRunAt: value.nextRunAt ?? null,
    status: value.status,
    paused: value.status === 'paused',
    schedule: value.schedule ?? null,
    definition: value
  }
}

function applyAutomationUpdate(
  current: readonly AutomationDefinition[],
  automationId: string,
  automation: AutomationDefinition | null
): AutomationDefinition[] | null {
  const index = current.findIndex((entry) => entry.id === automationId)
  if (!automation) {
    if (index < 0) return null
    return [...current.slice(0, index), ...current.slice(index + 1)]
  }
  const next = [...current]
  if (index < 0) next.push(automation)
  else next[index] = automation
  return next
}

function createWorkspaceEntry(
  appServer: WorkflowRunClient,
  threadId: string,
  map: Map<string, WorkspaceAutomationsEntry>
): WorkspaceAutomationsEntry {
  const acquired = acquireThreadClient(appServer, threadId)
  const { client, owned, scope } = acquired

  const notify = (): void => {
    if (entry.disposed) return
    for (const listener of entry.listeners) listener()
  }

  const isCurrentNotification = (): boolean =>
    !entry.disposed && (owned ? client.connectionKey() === scope : appServer.connectionKey() === scope)

  const upsert = (automation: AutomationDefinition): void => {
    if (entry.disposed) return
    if (!entry.loaded && entry.inFlight) entry.pendingUpdates.set(automation.id, automation)
    const next = applyAutomationUpdate(entry.items, automation.id, automation)
    if (!next) return
    entry.items = next
    notify()
  }

  const remove = (automationId: string): void => {
    if (entry.disposed) return
    if (!entry.loaded && entry.inFlight) entry.pendingUpdates.set(automationId, null)
    const next = applyAutomationUpdate(entry.items, automationId, null)
    if (!next) return
    entry.items = next
    notify()
  }

  const ensure = (): Promise<void> => {
    if (entry.disposed || entry.loaded) return Promise.resolve()
    if (entry.inFlight) return entry.inFlight
    const work = client.request('automation/list', {}).then((result) => {
      if (entry.disposed) return
      let merged = [...(result.automations ?? [])]
      for (const [automationId, pending] of entry.pendingUpdates) {
        merged = applyAutomationUpdate(merged, automationId, pending) ?? merged
      }
      entry.pendingUpdates.clear()
      entry.items = merged
      entry.loaded = true
      notify()
    }, () => {
      entry.pendingUpdates.clear()
    }).finally(() => {
      if (entry.inFlight === work) entry.inFlight = null
    })
    entry.inFlight = work
    return work
  }

  const stopNotifications = client.onNotification('automation/updated', (params) => {
    if (!isCurrentNotification()) return
    if (params.removed || !params.automation) remove(params.automationId)
    else upsert(params.automation)
  })

  const stopConnection = owned
    ? client.onConnectionChange((connected) => {
      if (!connected) entry.dispose()
    })
    : () => undefined

  const entry: WorkspaceAutomationsEntry = {
    scope,
    map,
    owned,
    appServer,
    items: [],
    loaded: false,
    inFlight: null,
    users: 0,
    disposed: false,
    pendingUpdates: new Map(),
    listeners: new Set(),
    ensure,
    upsert,
    remove,
    dispose() {
      if (entry.disposed) return
      entry.disposed = true
      if (map.get(scope) === entry) map.delete(scope)
      stopNotifications()
      stopConnection()
      acquired.dispose()
      entry.listeners.clear()
      entry.pendingUpdates.clear()
    }
  }

  map.set(scope, entry)
  return entry
}

export function retainWorkspaceAutomations(
  appServer: WorkflowRunClient,
  threadId: string
): WorkspaceAutomationsHandle {
  const map = mapFor(appServer)
  const scope = resolveThreadScope(appServer, threadId)
  const existing = map.get(scope)
  const entry = existing && !existing.disposed
    ? existing
    : createWorkspaceEntry(appServer, threadId, map)
  entry.users += 1
  touchEntry(entry)

  let released = false
  return {
    list: (targetThreadId) => entry.items
      .filter((automation) => automation.targetThreadId === targetThreadId)
      .map(toAutomation),
    ensure: () => entry.ensure(),
    subscribe(listener) {
      entry.listeners.add(listener)
      return () => { entry.listeners.delete(listener) }
    },
    upsert: (automation) => entry.upsert(automation),
    remove: (automationId) => entry.remove(automationId),
    release() {
      if (released) return
      released = true
      entry.users = Math.max(0, entry.users - 1)
      evictIdleWorkspaces(map)
    }
  }
}

export function disposeAutomationsCache(): void {
  for (const map of activeMaps) {
    for (const entry of [...map.values()]) entry.dispose()
    map.clear()
  }
  activeMaps.clear()
}
