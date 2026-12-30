import { useEffect, useSyncExternalStore } from 'react'
import type { LinkedChatSummary } from '../../../../shared/linkedChats'

const STALE_MS = 30_000
const MAX_CACHED_ENTRIES = 120

export interface FollowedChatUsageItem {
  readonly chat: LinkedChatSummary
  readonly totalTokens: number
  readonly costUsd: number | null
  readonly state: 'loading' | 'ready' | 'error'
}

export interface FollowedUsageState {
  readonly items: readonly FollowedChatUsageItem[]
  readonly loading: boolean
  readonly failed: boolean
}

interface CacheEntry {
  readonly threadId: string
  totalTokens: number
  costUsd: number | null
  state: 'loading' | 'ready' | 'error'
  fetchedAt: number
  inFlight: Promise<void> | null
}

const cache = new Map<string, CacheEntry>()
const listeners = new Set<() => void>()
let cacheVersion = 0

function cacheKey(workspacePath: string, threadId: string): string {
  return JSON.stringify([workspacePath, threadId])
}

function emit(): void {
  cacheVersion += 1
  for (const listener of listeners) listener()
}

function subscribeCache(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getCacheVersion(): number {
  return cacheVersion
}

export function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function trimCache(): void {
  while (cache.size > MAX_CACHED_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

export function invalidateFollowedUsage(threadId: string): void {
  let changed = false
  for (const entry of cache.values()) {
    if (entry.threadId !== threadId) continue
    entry.fetchedAt = 0
    changed = true
  }
  if (changed) emit()
}

function ensureFetched(chat: LinkedChatSummary): void {
  const key = cacheKey(chat.workspacePath, chat.threadId)
  const existing = cache.get(key)
  const now = Date.now()
  if (existing && (existing.inFlight !== null || now - existing.fetchedAt < STALE_MS)) {
    return
  }

  const entry: CacheEntry = existing ?? {
    threadId: chat.threadId,
    totalTokens: 0,
    costUsd: null,
    state: 'loading',
    fetchedAt: 0,
    inFlight: null
  }
  if (!existing) {
    cache.set(key, entry)
    trimCache()
  } else if (existing.state === 'error') {
    entry.state = 'loading'
  }

  entry.inFlight = window.api.appServer.sendRequest('usage/thread', {
    workspacePath: chat.workspacePath,
    threadId: chat.threadId
  })
    .then((result) => {
      const value = result as { totalTokens?: unknown; costUsd?: unknown } | null
      entry.totalTokens = numberOrNull(value?.totalTokens) ?? 0
      entry.costUsd = numberOrNull(value?.costUsd)
      entry.state = 'ready'
      entry.fetchedAt = Date.now()
    })
    .catch(() => {
      if (entry.state !== 'ready') entry.state = 'error'
      entry.fetchedAt = Date.now()
    })
    .finally(() => {
      entry.inFlight = null
      emit()
    })

  emit()
}

function readFollowedUsage(
  chats: readonly LinkedChatSummary[],
  active: boolean,
  _version: number
): FollowedUsageState {
  if (chats.length === 0) {
    return { items: [], loading: false, failed: false }
  }

  const items: FollowedChatUsageItem[] = chats.map((chat) => {
    const entry = cache.get(cacheKey(chat.workspacePath, chat.threadId))
    if (!entry) {
      return { chat, totalTokens: 0, costUsd: null, state: active ? 'loading' : 'ready' }
    }
    return {
      chat,
      totalTokens: entry.totalTokens,
      costUsd: entry.costUsd,
      state: entry.state
    }
  })

  const loading = items.every((item) => item.state === 'loading')
  const failed = items.every((item) => item.state === 'error')
  return { items, loading, failed }
}

export function useFollowedUsage(
  chats: readonly LinkedChatSummary[],
  active: boolean
): FollowedUsageState {
  const version = useSyncExternalStore(subscribeCache, getCacheVersion, getCacheVersion)

  useEffect(() => {
    if (!active || chats.length === 0) return
    for (const chat of chats) ensureFetched(chat)
  }, [active, chats, version])

  return readFollowedUsage(chats, active, version)
}
