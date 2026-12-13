import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useConnectionStore, type ServerCapabilities } from '../../stores/connectionStore'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { threadObservationTargetKey, type ThreadObservationTarget } from '../../utils/threadObservationScope'
import { ensureConductorRecord, findConductor } from './conductorThread'

export type ConductorThreadPrewarmer = (threadId: string, target: ThreadObservationTarget) => Promise<void>

let registeredPrewarmer: ConductorThreadPrewarmer | null = null

export function registerConductorPrewarmer(prewarmer: ConductorThreadPrewarmer | null): () => void {
  registeredPrewarmer = prewarmer
  return () => {
    if (registeredPrewarmer === prewarmer) registeredPrewarmer = null
  }
}

function resolveConductorObservationTarget(record: OwnedThreadRecord): ThreadObservationTarget | null {
  const workspaceKey = normalizeWorkspaceProjectKey(record.workspacePath)
  if (!workspaceKey) return null

  const foreground = useConnectionStore.getState()
  if (
    foreground.status === 'connected'
    && foreground.connectionKey
    && foreground.connectionId
    && normalizeWorkspaceProjectKey(foreground.connectionKey) === workspaceKey
  ) {
    return {
      threadId: record.threadId,
      workspaceKey,
      connectionKey: foreground.connectionKey,
      connectionId: foreground.connectionId,
      capabilities: foreground.capabilities
    }
  }

  const chat = useWorkspaceProjectsStore.getState().chat
  if (
    chat?.loaded
    && chat.connectionKey
    && chat.connectionId
    && normalizeWorkspaceProjectKey(chat.path) === workspaceKey
  ) {
    return {
      threadId: record.threadId,
      workspaceKey,
      connectionKey: chat.connectionKey,
      connectionId: chat.connectionId,
      capabilities: (chat.capabilities ?? null) as ServerCapabilities | null
    }
  }

  return null
}

export function prewarmConductor(): void {
  const record = findConductor()
  if (!record) return
  void ensureConductorRecord().catch(() => {})
  const target = resolveConductorObservationTarget(record)
  if (target && registeredPrewarmer) {
    void registeredPrewarmer(record.threadId, target)
  }
}

export function startConductorPrewarm(): () => void {
  let stopped = false
  let scheduledKey: string | null = null
  let cancelIdle: (() => void) | null = null

  const schedule = (): void => {
    if (stopped) return
    const record = findConductor()
    if (!record) {
      scheduledKey = null
      return
    }
    const target = resolveConductorObservationTarget(record)
    if (!target) return
    const key = threadObservationTargetKey(target)
    if (scheduledKey === key) return
    scheduledKey = key
    cancelIdle?.()
    const run = (): void => {
      cancelIdle = null
      if (!stopped) prewarmConductor()
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 1000 })
      cancelIdle = () => window.cancelIdleCallback(id)
    } else {
      const id = window.setTimeout(run, 150)
      cancelIdle = () => window.clearTimeout(id)
    }
  }

  const stops = [
    useOwnedThreadsStore.subscribe(schedule),
    useWorkspaceProjectsStore.subscribe(schedule),
    useConnectionStore.subscribe(schedule)
  ]
  schedule()

  return () => {
    stopped = true
    cancelIdle?.()
    cancelIdle = null
    stops.forEach((stop) => stop())
  }
}
