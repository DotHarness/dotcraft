import { create } from 'zustand'
import type { ItemId } from '@dotcraft/avatar'
import { showFindToast } from './findToast'
import { usePetStore } from './petStore'

/** Covers the longest drop animation plus a short rest on the composer edge. */
export const COLLECT_DELAY_MS = 2800
/** Matches the gift-collect animation. */
export const COLLECT_DURATION_MS = 420

interface Gift {
  key: number
  id: ItemId
  collecting?: boolean
}

interface GiftState {
  /** Unopened finds. The item is already in the bag, so a restart simply drops them. */
  gifts: Gift[]
  opened: Gift | null
  dropRevision: number
  openRevision: number
  stages: number
  open(key: number): void
  dismiss(): void
  clearWaiting(): void
}

let nextKey = 1

export const useGiftStore = create<GiftState>((set, get) => ({
  gifts: [],
  opened: null,
  dropRevision: 0,
  openRevision: 0,
  stages: 0,
  open(key) {
    const gift = get().gifts.find((candidate) => candidate.key === key)
    if (!gift) return
    set((state) => ({
      gifts: state.gifts.filter((candidate) => candidate.key !== key),
      opened: gift,
      openRevision: state.openRevision + 1
    }))
  },
  dismiss() {
    set({ opened: null })
  },
  clearWaiting() {
    set({ gifts: [] })
  }
}))

function scheduleCollect(key: number): void {
  window.setTimeout(() => {
    if (!usePetStore.getState().settings.autoCollect) return
    useGiftStore.setState((state) => ({
      gifts: state.gifts.map((gift) => (gift.key === key ? { ...gift, collecting: true } : gift))
    }))
    window.setTimeout(() => {
      const gift = useGiftStore.getState().gifts.find((candidate) => candidate.key === key)
      if (!gift) return
      useGiftStore.setState((state) => ({ gifts: state.gifts.filter((candidate) => candidate.key !== key) }))
      showFindToast(gift.id)
    }, COLLECT_DURATION_MS)
  }, COLLECT_DELAY_MS)
}

export function presentFind(id: ItemId): void {
  if (useGiftStore.getState().stages === 0) {
    showFindToast(id)
    return
  }
  const key = nextKey++
  useGiftStore.setState((state) => ({
    gifts: [...state.gifts, { key, id }],
    dropRevision: state.dropRevision + 1
  }))
  if (usePetStore.getState().settings.autoCollect) scheduleCollect(key)
}

export function registerGiftStage(): () => void {
  useGiftStore.setState((state) => ({ stages: state.stages + 1 }))
  return () => useGiftStore.setState((state) => ({ stages: state.stages - 1 }))
}
