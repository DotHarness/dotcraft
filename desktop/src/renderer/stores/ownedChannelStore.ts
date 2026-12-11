import { create } from 'zustand'
import type { OwnedChannelMessage, OwnedChannelSnapshot } from '../../shared/ownedThreads'
import { useOwnedThreadsStore } from './ownedThreadsStore'
import { useThreadStore } from './threadStore'

export const EMPTY_OWNED_CHANNEL_MESSAGES: readonly OwnedChannelMessage[] = []

interface OwnedChannelState {
  byThreadId: Readonly<Record<string, OwnedChannelSnapshot>>
  setSnapshots(snapshots: readonly OwnedChannelSnapshot[]): void
  applySnapshot(snapshot: OwnedChannelSnapshot): void
  reset(): void
}

export const useOwnedChannelStore = create<OwnedChannelState>((set) => ({
  byThreadId: {},
  setSnapshots(snapshots) {
    const next: Record<string, OwnedChannelSnapshot> = {}
    for (const snapshot of snapshots) next[snapshot.threadId] = snapshot
    set({ byThreadId: next })
  },
  applySnapshot(snapshot) {
    set((state) => ({
      byThreadId: { ...state.byThreadId, [snapshot.threadId]: snapshot }
    }))
  },
  reset() {
    set({ byThreadId: {} })
  }
}))

export function startOwnedChannelSync(): () => void {
  const api = window.api?.threadTasks
  if (!api?.listOwnedChannels) return () => {}
  let active = true
  let lastViewing: string | null | undefined

  void api.listOwnedChannels().then((snapshots) => {
    if (active) useOwnedChannelStore.getState().setSnapshots(snapshots)
  }, () => {})
  const stopChanged = api.onOwnedChannelChanged?.((snapshot) => {
    if (active) useOwnedChannelStore.getState().applySnapshot(snapshot)
  })

  const currentViewingThreadId = (): string | null => {
    const activeThreadId = useThreadStore.getState().activeThreadId
    if (!activeThreadId) return null
    const owned = useOwnedThreadsStore.getState().records.find((record) => record.threadId === activeThreadId)
    return owned?.presentation === 'chat' ? activeThreadId : null
  }

  const syncViewing = (): void => {
    if (!active) return
    const next = currentViewingThreadId()
    if (next !== lastViewing) {
      lastViewing = next
      void api.setOwnedChannelViewing?.(next).catch(() => {})
    }
    if (next && document.hasFocus()) {
      void api.markOwnedChannelRead?.(next).catch(() => {})
    }
  }

  const onFocus = (): void => {
    const current = currentViewingThreadId()
    if (current) void api.markOwnedChannelRead?.(current).catch(() => {})
  }

  syncViewing()
  const stopThread = useThreadStore.subscribe(syncViewing)
  const stopOwned = useOwnedThreadsStore.subscribe(syncViewing)
  window.addEventListener('focus', onFocus)

  return () => {
    active = false
    stopChanged?.()
    stopThread()
    stopOwned()
    window.removeEventListener('focus', onFocus)
    if (lastViewing) void api.setOwnedChannelViewing?.(null).catch(() => {})
  }
}

export function useOwnedChannelMessages(threadId: string | null | undefined): readonly OwnedChannelMessage[] {
  return useOwnedChannelStore((s) => (threadId ? s.byThreadId[threadId]?.messages ?? EMPTY_OWNED_CHANNEL_MESSAGES : EMPTY_OWNED_CHANNEL_MESSAGES))
}

export function useOwnedChannelUnreadCount(threadId: string | null | undefined): number {
  return useOwnedChannelStore((s) => (threadId ? s.byThreadId[threadId]?.unreadCount ?? 0 : 0))
}
