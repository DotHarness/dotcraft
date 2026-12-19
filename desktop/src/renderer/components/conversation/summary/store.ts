import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { disposeAutomationsCache } from './automationsCache'
import { clearProjectActionsCache } from './EnvironmentSection'
import { startSummaryFeed, type SummaryFeed, type SummaryState } from './feed'
import type { SummaryServices } from './summaryServices'
import { resolveThreadScope } from './threadClient'
import { useSubAgentTaskTree } from '../../../hooks/useSubAgentTaskTree'
import { retainThreadTaskFeed } from '../../../stores/threadTaskFeed'

export const SUMMARY_IDLE_FEED_LIMIT = 12

interface FeedEntry {
  readonly key: string
  readonly scope: string
  state: SummaryState | null
  readonly listeners: Set<() => void>
  feed: SummaryFeed | null
}

const feeds = new Map<string, FeedEntry>()
let feedServices: SummaryServices | null = null

function cacheKeyFor(scope: string, threadId: string): string {
  return `${scope}\u0000${threadId}`
}

function touchEntry(entry: FeedEntry): void {
  if (feeds.get(entry.key) !== entry) return
  feeds.delete(entry.key)
  feeds.set(entry.key, entry)
}

function entryFor(
  services: SummaryServices,
  threadId: string,
  scope = resolveThreadScope(services.appServer, threadId)
): FeedEntry {
  if (feedServices !== services) disposeSummaryFeeds()
  feedServices = services
  const key = cacheKeyFor(scope, threadId)
  const existing = feeds.get(key)
  if (existing) return existing

  const entry: FeedEntry = { key, scope, state: null, listeners: new Set(), feed: null }
  feeds.set(key, entry)
  entry.feed = startSummaryFeed(
    services,
    threadId,
    (state) => {
      entry.state = state
      for (const listener of entry.listeners) listener()
    },
    () => {
      if (feeds.get(key) !== entry) return
      feeds.delete(key)
      entry.feed?.stop()
      entry.feed = null
      for (const listener of entry.listeners) listener()
    }
  )
  return entry
}

function evictIdleFeeds(): void {
  const idle = [...feeds.values()].filter((entry) => entry.listeners.size === 0)
  for (const entry of idle.slice(0, Math.max(0, idle.length - SUMMARY_IDLE_FEED_LIMIT))) {
    entry.feed?.stop()
    feeds.delete(entry.key)
  }
}

export function disposeSummaryFeeds(): void {
  for (const entry of feeds.values()) entry.feed?.stop()
  feeds.clear()
  feedServices = null
  disposeAutomationsCache()
  clearProjectActionsCache()
}

export function stopSummaryTerminal(services: SummaryServices, threadId: string, sessionId: string): Promise<void> {
  return entryFor(services, threadId).feed!.stopTerminal(sessionId)
}

export function stopSummaryWorkflow(services: SummaryServices, threadId: string, runId: string): Promise<void> {
  return entryFor(services, threadId).feed!.stopWorkflow(runId)
}

export function stopSummaryCustomTask(services: SummaryServices, threadId: string, taskId: string): Promise<void> {
  return entryFor(services, threadId).feed!.stopCustomTask(taskId)
}

export function runSummaryAutomation(services: SummaryServices, threadId: string, automationId: string): Promise<void> {
  return entryFor(services, threadId).feed!.runAutomation(automationId)
}

export function setSummaryAutomationPaused(
  services: SummaryServices,
  threadId: string,
  automationId: string,
  paused: boolean
): Promise<void> {
  return entryFor(services, threadId).feed!.setAutomationPaused(automationId, paused)
}

export function deleteSummaryAutomation(services: SummaryServices, threadId: string, automationId: string): Promise<void> {
  return entryFor(services, threadId).feed!.deleteAutomation(automationId)
}

function useSummaryScope(services: SummaryServices, threadId: string | null): string {
  const subscribe = useCallback((changed: () => void) => services.appServer.onConnectionChange(changed), [services])
  const snapshot = useCallback(
    () => (threadId ? resolveThreadScope(services.appServer, threadId) : ''),
    [services, threadId]
  )
  return useSyncExternalStore(subscribe, snapshot)
}

export function useSummaryState(services: SummaryServices, threadId: string | null): SummaryState | null {
  const scope = useSummaryScope(services, threadId)
  const subscribe = useCallback((onStoreChange: () => void) => {
    if (!threadId) return () => undefined
    const entry = entryFor(services, threadId, scope)
    touchEntry(entry)
    entry.listeners.add(onStoreChange)
    if (entry.state?.ready) {
      void entry.feed?.refreshTerminals()
    }
    return () => {
      entry.listeners.delete(onStoreChange)
      evictIdleFeeds()
    }
  }, [services, threadId, scope])

  const getSnapshot = useCallback(
    () => (threadId ? entryFor(services, threadId, scope).state : null),
    [services, threadId, scope]
  )

  return useSyncExternalStore(subscribe, getSnapshot)
}

export type RunningOtherKind = 'shell' | 'workflow' | 'task'

export interface RunningWork {
  readonly total: number
  readonly subagents: number
  readonly others: number
  readonly othersKind: RunningOtherKind
}

export function runningWorkOf(subagents: number, workflows: number, shells: number, customTasks = 0): RunningWork {
  const others = workflows + shells + customTasks
  const othersKind: RunningOtherKind = customTasks > 0 ? 'task'
    : workflows > 0 && shells === 0 ? 'workflow'
      : shells > 0 && workflows === 0 ? 'shell'
        : 'task'
  return { total: subagents + others, subagents, others, othersKind }
}

export function useRunningWork(services: SummaryServices, threadId: string | null, turnRunning: boolean): RunningWork {
  const scope = useSummaryScope(services, threadId)
  useEffect(() => {
    if (!threadId) return
    const tasks = retainThreadTaskFeed(services.appServer, threadId)
    void tasks.ensure()
    return tasks.release
  }, [services, threadId, scope])
  const { activeAgents, workflows, terminals, customTasks } = useSubAgentTaskTree(threadId)
  return runningWorkOf(activeAgents, workflows, turnRunning ? terminals : 0, customTasks)
}
