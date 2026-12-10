import type { DesktopPluginHost, DesktopPluginLinkedChat } from '@dotcraft/plugin'
import { useEffect, useState, useSyncExternalStore } from 'react'

const STALE_MS = 30_000
const MAX_CACHED_ENTRIES = 120
const EMPTY_CHATS: readonly DesktopPluginLinkedChat[] = []

export interface FollowedChatUsageItem {
  readonly chat: DesktopPluginLinkedChat
  readonly totalTokens: number
  readonly turns: number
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
  turns: number
  costUsd: number | null
  state: 'loading' | 'ready' | 'error'
  fetchedAt: number
  inFlight: Promise<void> | null
}

const cache = new Map<string, CacheEntry>()
const listeners = new Set<() => void>()
let cacheVersion = 0
let feedHost: DesktopPluginHost | null = null

export function setFollowedUsageHost(host: DesktopPluginHost): void {
  feedHost = host
}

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

function numberOrNull(value: unknown): number | null {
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

export function resetFollowedUsageCacheForTest(): void {
  cache.clear()
  cacheVersion = 0
  feedHost = null
}

function ensureFetched(host: DesktopPluginHost, chat: DesktopPluginLinkedChat): void {
  if (!chat.workspacePath || !chat.threadId) return
  const appServer = host.appServer ?? feedHost?.appServer
  if (!appServer) return

  const key = cacheKey(chat.workspacePath, chat.threadId)
  const existing = cache.get(key)
  const now = Date.now()
  if (existing && (existing.inFlight !== null || (existing.state === 'ready' && now - existing.fetchedAt < STALE_MS))) {
    return
  }

  const entry: CacheEntry = existing ?? {
    threadId: chat.threadId,
    totalTokens: 0,
    turns: 0,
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

  const request = appServer.request('usage/thread', {
    workspacePath: chat.workspacePath,
    threadId: chat.threadId
  })
    .then((result) => {
      const value = result as { totalTokens?: unknown; turns?: unknown; costUsd?: unknown } | null
      entry.totalTokens = numberOrNull(value?.totalTokens) ?? 0
      entry.turns = numberOrNull(value?.turns) ?? 0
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

  entry.inFlight = request
  emit()
}

export function useFollowedChats(
  host: DesktopPluginHost,
  parentThreadId: string | null
): readonly DesktopPluginLinkedChat[] {
  const linkedChatsApi = host.linkedChats ?? feedHost?.linkedChats
  const [chats, setChats] = useState<readonly DesktopPluginLinkedChat[]>(() =>
    parentThreadId && linkedChatsApi ? linkedChatsApi.list(parentThreadId) : EMPTY_CHATS
  )

  useEffect(() => {
    if (!parentThreadId || !linkedChatsApi) {
      setChats(EMPTY_CHATS)
      return
    }
    setChats(linkedChatsApi.list(parentThreadId))
    return linkedChatsApi.onChange(parentThreadId, setChats)
  }, [linkedChatsApi, parentThreadId])

  return chats
}

export function useFollowedUsage(
  host: DesktopPluginHost,
  chats: readonly DesktopPluginLinkedChat[],
  active: boolean
): FollowedUsageState {
  const version = useSyncExternalStore(subscribeCache, getCacheVersion, getCacheVersion)

  useEffect(() => {
    if (!active || chats.length === 0) return
    for (const chat of chats) ensureFetched(host, chat)
  }, [active, chats, host, version])

  if (chats.length === 0) {
    return { items: [], loading: false, failed: false }
  }

  const items: FollowedChatUsageItem[] = chats.map((chat) => {
    const entry = cache.get(cacheKey(chat.workspacePath, chat.threadId))
    if (!entry) {
      return { chat, totalTokens: 0, turns: 0, costUsd: null, state: active ? 'loading' : 'ready' }
    }
    return {
      chat,
      totalTokens: entry.totalTokens,
      turns: entry.turns,
      costUsd: entry.costUsd,
      state: entry.state
    }
  })

  const loading = items.every((item) => item.state === 'loading')
  const failed = items.every((item) => item.state === 'error')
  return { items, loading, failed }
}
