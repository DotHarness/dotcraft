import { useEffect } from 'react'
import { create } from 'zustand'
import type { LinkedChatStart, LinkedChatSummary } from '../../shared/linkedChats'
import { isPendingThreadArchive } from './pendingThreadArchives'

const EMPTY: readonly LinkedChatSummary[] = []

interface LinkedChatsState {
  byParent: Readonly<Record<string, readonly LinkedChatSummary[]>>
  startsByThread: ReadonlyMap<string, LinkedChatStart>
  setLinkedChats(parentThreadId: string, chats: readonly LinkedChatSummary[]): void
  setLinkedChatStarts(starts: readonly LinkedChatStart[]): void
}

export const useLinkedChatsStore = create<LinkedChatsState>((set) => ({
  byParent: {},
  startsByThread: new Map(),
  setLinkedChats(parentThreadId, chats) {
    set((state) => ({ byParent: { ...state.byParent, [parentThreadId]: chats } }))
  },
  setLinkedChatStarts(starts) {
    set({ startsByThread: new Map(starts.map((start) => [start.threadId, start])) })
  }
}))

const tracked = new Map<string, number>()
let stopListening: (() => void) | null = null

export function loadLinkedChats(parentThreadId: string): Promise<readonly LinkedChatSummary[]> {
  const read = window.api?.threadTasks?.linkedChats
  if (!read) return Promise.resolve(useLinkedChatsStore.getState().byParent[parentThreadId] ?? EMPTY)
  return read(parentThreadId).then((linked) => {
    const chats = linked.filter((chat) => !isPendingThreadArchive(chat.projectId, chat.threadId))
    if (JSON.stringify(chats) !== JSON.stringify(useLinkedChatsStore.getState().byParent[parentThreadId] ?? EMPTY)) {
      useLinkedChatsStore.getState().setLinkedChats(parentThreadId, chats)
    }
    return chats
  }, () => useLinkedChatsStore.getState().byParent[parentThreadId] ?? EMPTY)
}

export async function unfollowLinkedChat(parentThreadId: string, chat: Pick<LinkedChatSummary, 'threadId' | 'projectId'>): Promise<void> {
  const result = await window.api.threadTasks.unfollowLinkedChat({ threadId: parentThreadId, childThreadId: chat.threadId, projectId: chat.projectId })
  if (!result.ok) throw new Error(result.error)
  const chats = useLinkedChatsStore.getState().byParent[parentThreadId] ?? EMPTY
  useLinkedChatsStore.getState().setLinkedChats(parentThreadId,
    chats.filter((candidate) => candidate.threadId !== chat.threadId || candidate.projectId !== chat.projectId))
}

let startsTracked = 0

function loadLinkedChatStarts(): void {
  void window.api.threadTasks.linkedChatStarts().then((starts) => {
    const { startsByThread, setLinkedChatStarts } = useLinkedChatsStore.getState()
    if (JSON.stringify(starts) !== JSON.stringify([...startsByThread.values()])) setLinkedChatStarts(starts)
  }, () => undefined)
}

export function refreshLinkedChats(): void {
  for (const parent of tracked.keys()) void loadLinkedChats(parent)
}

function listenForChanges(): void {
  stopListening ??= window.api?.threadTasks?.onLinkedChatsChanged?.(() => {
    refreshLinkedChats()
    if (startsTracked > 0) loadLinkedChatStarts()
  }) ?? null
}

function stopListeningWhenIdle(): void {
  if (tracked.size > 0 || startsTracked > 0) return
  stopListening?.()
  stopListening = null
}

export function trackLinkedChats(parentThreadId: string): () => void {
  tracked.set(parentThreadId, (tracked.get(parentThreadId) ?? 0) + 1)
  if (tracked.get(parentThreadId) === 1) void loadLinkedChats(parentThreadId)
  listenForChanges()
  return () => {
    const count = (tracked.get(parentThreadId) ?? 1) - 1
    if (count > 0) tracked.set(parentThreadId, count)
    else tracked.delete(parentThreadId)
    stopListeningWhenIdle()
  }
}

function trackLinkedChatStarts(): () => void {
  startsTracked += 1
  if (startsTracked === 1) loadLinkedChatStarts()
  listenForChanges()
  return () => {
    startsTracked -= 1
    stopListeningWhenIdle()
  }
}

export function useLinkedChatStartsTracking(): void {
  useEffect(() => trackLinkedChatStarts(), [])
}

export function useLinkedChatStart(threadId: string): LinkedChatStart | undefined {
  return useLinkedChatsStore((state) => state.startsByThread.get(threadId))
}

export async function detachLinkedChat(start: Pick<LinkedChatStart, 'threadId' | 'projectId'>): Promise<void> {
  const result = await window.api.threadTasks.detachLinkedChat({ threadId: start.threadId, projectId: start.projectId })
  if (!result.ok) throw new Error(result.error)
  const { startsByThread, setLinkedChatStarts } = useLinkedChatsStore.getState()
  setLinkedChatStarts([...startsByThread.values()].filter((candidate) => candidate.threadId !== start.threadId))
}

export function useIsLinkedChat(parentThreadId: string | null | undefined, threadId: string): boolean {
  useEffect(() => (parentThreadId ? trackLinkedChats(parentThreadId) : undefined), [parentThreadId])
  return useLinkedChatsStore((state) =>
    Boolean(parentThreadId && state.byParent[parentThreadId]?.some((chat) => chat.threadId === threadId)))
}

export function useLinkedChats(parentThreadId: string | null | undefined): readonly LinkedChatSummary[] {
  useEffect(() => (parentThreadId ? trackLinkedChats(parentThreadId) : undefined), [parentThreadId])
  return useLinkedChatsStore((state) => (parentThreadId ? state.byParent[parentThreadId] : undefined) ?? EMPTY)
}
