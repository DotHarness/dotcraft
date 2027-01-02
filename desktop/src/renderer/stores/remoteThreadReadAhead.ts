import { isHiddenThread } from '../../shared/hiddenThreads'
import { isRemoteProjectKey, normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { isSubAgentThread } from '../utils/subAgentThreads'
import { threadObservationTargetKey, type ThreadObservationTarget } from '../utils/threadObservationScope'
import type { ThreadSummary, Turn } from '../types/thread'

const REMOTE_READ_AHEAD_LIMIT = 5
export const REMOTE_READ_AHEAD_SETTLE_MS = 500
const REMOTE_READ_AHEAD_CACHE_MAX = 20

export interface RemoteThreadReadAheadEntry {
  threadId: string
  target: ThreadObservationTarget
  lastActiveAt: string
  turns: Turn[]
  turnCursor: string | null
  itemsRevision: string | null
}

export interface RemoteThreadReadAheadState {
  connected: boolean
  workspaceKey: string
  connectionKey: string | null
  connectionId: string | null
  capabilities: ThreadObservationTarget['capabilities']
  threadListWorkspaceKey: string | null
  threadList: readonly ThreadSummary[]
  activeThreadId: string | null
  restoringThreadId: string | null
  isWarm(threadId: string, target: ThreadObservationTarget): boolean
  isLive(threadId: string): boolean
}

export interface RemoteThreadReadAheadHost {
  getState(): RemoteThreadReadAheadState
  isTargetCurrent(target: ThreadObservationTarget): boolean
  readTurns(target: ThreadObservationTarget, threadId: string): Promise<{ turns: Turn[]; nextCursor: string | null; itemsRevision?: string | null }>
}

export interface RemoteThreadReadAhead {
  schedule(): void
  prune(): void
  take(target: ThreadObservationTarget): RemoteThreadReadAheadEntry | undefined
  peekInFlight(target: ThreadObservationTarget): Promise<RemoteThreadReadAheadEntry | null> | undefined
  dispose(): void
}

function compareLastActiveDescending(left: ThreadSummary, right: ThreadSummary): number {
  const leftTime = Date.parse(left.lastActiveAt || '')
  const rightTime = Date.parse(right.lastActiveAt || '')
  const leftValid = Number.isFinite(leftTime)
  const rightValid = Number.isFinite(rightTime)
  if (leftValid && rightValid && leftTime !== rightTime) return rightTime - leftTime
  if (leftValid !== rightValid) return rightValid ? 1 : -1
  return 0
}

export function createRemoteThreadReadAhead(host: RemoteThreadReadAheadHost): RemoteThreadReadAhead {
  const entries = new Map<string, RemoteThreadReadAheadEntry>()
  const failed = new Map<string, { target: ThreadObservationTarget; lastActiveAt: string }>()
  let activeRead: { key: string; promise: Promise<RemoteThreadReadAheadEntry | null> } | null = null
  let timer: ReturnType<typeof globalThis.setTimeout> | null = null
  let running = false
  let disposed = false

  const prune = (): void => {
    for (const [key, entry] of entries) {
      if (!host.isTargetCurrent(entry.target)) entries.delete(key)
    }
    for (const [key, item] of failed) {
      if (!host.isTargetCurrent(item.target)) failed.delete(key)
    }
  }

  const keep = (key: string, entry: RemoteThreadReadAheadEntry): void => {
    entries.delete(key)
    entries.set(key, entry)
    if (entries.size > REMOTE_READ_AHEAD_CACHE_MAX) {
      const oldestKey = entries.keys().next().value
      if (oldestKey !== undefined) entries.delete(oldestKey)
    }
  }

  const nextCandidate = (): { thread: ThreadSummary; target: ThreadObservationTarget } | undefined => {
    const state = host.getState()
    if (!state.connected || !state.connectionKey || !state.connectionId) return undefined
    if (!isRemoteProjectKey(state.connectionKey)) return undefined
    if (!state.workspaceKey || normalizeWorkspaceProjectKey(state.connectionKey) !== state.workspaceKey) return undefined
    if (state.threadListWorkspaceKey !== state.workspaceKey) return undefined
    if (state.restoringThreadId !== null) return undefined

    const recent = state.threadList
      .filter(thread => thread.status !== 'archived' && !isHiddenThread(thread) && !isSubAgentThread(thread))
      .sort(compareLastActiveDescending)
      .slice(0, REMOTE_READ_AHEAD_LIMIT)

    for (const thread of recent) {
      if (thread.id === state.activeThreadId) continue
      const target: ThreadObservationTarget = {
        threadId: thread.id,
        workspaceKey: state.workspaceKey,
        connectionKey: state.connectionKey,
        connectionId: state.connectionId,
        capabilities: state.capabilities,
        originChannel: thread.originChannel
      }
      if (state.isWarm(thread.id, target)) continue
      const key = threadObservationTargetKey(target)
      const version = thread.lastActiveAt ?? ''
      if (failed.get(key)?.lastActiveAt === version) continue
      const existing = entries.get(key)
      if (existing) {
        if (existing.lastActiveAt === version) continue
        if (state.isLive(thread.id)) continue
      }
      return { thread, target }
    }
    return undefined
  }

  const load = async (thread: ThreadSummary, target: ThreadObservationTarget): Promise<void> => {
    const key = threadObservationTargetKey(target)
    const version = thread.lastActiveAt ?? ''
    const promise = (async (): Promise<RemoteThreadReadAheadEntry | null> => {
      try {
        const page = await host.readTurns(target, thread.id)
        if (disposed || !host.isTargetCurrent(target)) return null
        const entry: RemoteThreadReadAheadEntry = {
          threadId: thread.id,
          target,
          lastActiveAt: version,
          turns: [...page.turns].reverse(),
          turnCursor: page.nextCursor,
          itemsRevision: page.itemsRevision ?? null
        }
        failed.delete(key)
        const state = host.getState()
        if (state.activeThreadId !== thread.id && !state.isWarm(thread.id, target)) {
          keep(key, entry)
        }
        return entry
      } catch {
        if (!disposed && host.isTargetCurrent(target)) {
          failed.set(key, { target, lastActiveAt: version })
        }
        return null
      } finally {
        if (activeRead?.key === key) activeRead = null
      }
    })()

    activeRead = { key, promise }
    await promise
  }

  const run = async (): Promise<void> => {
    if (disposed) return
    running = true
    try {
      while (!disposed) {
        prune()
        const candidate = nextCandidate()
        if (!candidate) break
        await load(candidate.thread, candidate.target)
      }
    } finally {
      running = false
    }
  }

  const schedule = (): void => {
    if (disposed) return
    prune()
    if (running || timer !== null || !nextCandidate()) return
    timer = globalThis.setTimeout(() => {
      timer = null
      void run()
    }, REMOTE_READ_AHEAD_SETTLE_MS)
  }

  return {
    schedule,
    prune,
    take(target) {
      const key = threadObservationTargetKey(target)
      const entry = entries.get(key)
      if (entry) entries.delete(key)
      return entry
    },
    peekInFlight(target) {
      const key = threadObservationTargetKey(target)
      return activeRead?.key === key ? activeRead.promise : undefined
    },
    dispose() {
      disposed = true
      if (timer !== null) {
        globalThis.clearTimeout(timer)
        timer = null
      }
      activeRead = null
      entries.clear()
      failed.clear()
    }
  }
}
