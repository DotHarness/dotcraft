import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { startSummaryFeed, type SummaryFeed, type SummaryState } from './feed'
import type { SummaryServices } from './summaryServices'
import { useSubAgentTaskTree } from '../../../hooks/useSubAgentTaskTree'
import { retainThreadTaskFeed } from '../../../stores/threadTaskFeed'

const IDLE_FEED_LIMIT = 4

interface FeedEntry {
  readonly scope: string
  state: SummaryState | null
  readonly listeners: Set<(state: SummaryState) => void>
  feed: SummaryFeed | null
}

const feeds = new Map<string, FeedEntry>()
let feedServices: SummaryServices | null = null
let feedScope: string | null = null

function entryFor(services: SummaryServices, threadId: string): FeedEntry {
  const scope = services.appServer.connectionKey()
  if (feedServices !== services || feedScope !== scope) disposeSummaryFeeds()
  feedServices = services
  feedScope = scope
  const threadScope = services.appServer.connectionKey(threadId)
  const existing = feeds.get(threadId)
  if (existing) {
    feeds.delete(threadId)
    if (existing.scope === threadScope) {
      feeds.set(threadId, existing)
      return existing
    }
    existing.feed?.stop()
  }
  const entry: FeedEntry = { scope: threadScope, state: null, listeners: new Set(), feed: null }
  feeds.set(threadId, entry)
  entry.feed = startSummaryFeed(services, threadId, (state) => {
    entry.state = state
    for (const listener of entry.listeners) listener(state)
  })
  return entry
}

function evictIdleFeeds(): void {
  const idle = [...feeds].filter(([, entry]) => entry.listeners.size === 0)
  const left = idle.filter(([threadId, entry]) => feedServices?.appServer.connectionKey(threadId) !== entry.scope)
  const kept = idle.filter((candidate) => !left.includes(candidate))
  for (const [threadId, entry] of [...left, ...kept.slice(0, Math.max(0, kept.length - IDLE_FEED_LIMIT))]) {
    entry.feed?.stop()
    feeds.delete(threadId)
  }
}

export function disposeSummaryFeeds(): void {
  for (const entry of feeds.values()) entry.feed?.stop()
  feeds.clear()
  feedServices = null
  feedScope = null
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
    () => `${services.appServer.connectionKey()}\u0000${threadId ? services.appServer.connectionKey(threadId) : ''}`,
    [services, threadId]
  )
  return useSyncExternalStore(subscribe, snapshot)
}

export function useSummaryState(services: SummaryServices, threadId: string | null): SummaryState | null {
  const scope = useSummaryScope(services, threadId)
  const [state, setState] = useState<SummaryState | null>(() => threadId ? entryFor(services, threadId).state : null)
  useEffect(() => {
    if (!threadId) {
      setState(null)
      return
    }
    const entry = entryFor(services, threadId)
    setState(entry.state)
    entry.listeners.add(setState)
    if (entry.state?.ready) {
      void entry.feed?.refreshTerminals()
    }
    return () => {
      entry.listeners.delete(setState)
      evictIdleFeeds()
    }
  }, [services, threadId, scope])
  return state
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
