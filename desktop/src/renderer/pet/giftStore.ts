import { create } from 'zustand'
import type { ItemId, Rarity } from '@dotcraft/avatar'
import { resolveDailyCheckInStatus } from '../../shared/dailyCheckIn'
import { useDailyCheckInStore } from './dailyCheckInStore'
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

interface DailyGift {
  key: number
  date: string
  rarity: Rarity
  collecting?: boolean
}

interface GiftState {
  /** Unopened finds. The item is already in the bag, so a restart simply drops them. */
  gifts: Gift[]
  dailyGift: DailyGift | null
  opened: Gift | null
  dropRevision: number
  openRevision: number
  stages: number
  open(key: number): void
  dismiss(): void
  clearWaiting(): void
}

let nextKey = 1
let dailyCollectTimer: number | null = null

export function cancelDailyCollect(): void {
  if (dailyCollectTimer !== null) {
    window.clearTimeout(dailyCollectTimer)
    dailyCollectTimer = null
  }
}

export const useGiftStore = create<GiftState>((set, get) => ({
  gifts: [],
  dailyGift: null,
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
    cancelDailyCollect()
    const waitingDaily = get().dailyGift
    set({ gifts: [], dailyGift: null })
    if (waitingDaily) {
      usePetStore.getState().claimDailyCheckIn(waitingDaily.date)
    }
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

function scheduleDailyCollect(key: number, todayKey: string): void {
  cancelDailyCollect()
  dailyCollectTimer = window.setTimeout(() => {
    dailyCollectTimer = null
    const pet = usePetStore.getState()
    const current = useGiftStore.getState().dailyGift
    if (
      !pet.settings.autoCollect ||
      !pet.settings.visible ||
      !pet.settings.customization ||
      !current ||
      current.key !== key ||
      useDailyCheckInStore.getState().open
    ) {
      return
    }
    useGiftStore.setState({ dailyGift: { ...current, collecting: true } })
    dailyCollectTimer = window.setTimeout(() => {
      dailyCollectTimer = null
      const after = useGiftStore.getState().dailyGift
      if (!after || after.key !== key) return
      useGiftStore.setState({ dailyGift: null })
      const roll = usePetStore.getState().claimDailyCheckIn(todayKey)
      if (roll) showFindToast(roll.itemId)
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

export function presentDailyCheckIn(todayKey: string): void {
  const pet = usePetStore.getState()
  if (!pet.hydrated || !pet.settings.visible || !pet.settings.customization) return
  const status = resolveDailyCheckInStatus(pet.settings.checkIn, todayKey)
  if (status.claimedToday) {
    if (useGiftStore.getState().dailyGift) {
      cancelDailyCollect()
      useGiftStore.setState({ dailyGift: null })
    }
    return
  }
  if (useDailyCheckInStore.getState().open) return
  const existing = useGiftStore.getState().dailyGift
  if (existing && existing.date === todayKey) return

  if (useGiftStore.getState().stages === 0) {
    if (!pet.settings.autoCollect) return
    const roll = pet.claimDailyCheckIn(todayKey)
    if (roll) showFindToast(roll.itemId)
    return
  }

  const key = nextKey++
  useGiftStore.setState((state) => ({
    dailyGift: { key, date: todayKey, rarity: status.floorRarity },
    dropRevision: state.dropRevision + 1
  }))
  if (pet.settings.autoCollect) scheduleDailyCollect(key, todayKey)
}

export function clearDailyGift(): void {
  cancelDailyCollect()
  useGiftStore.setState((state) => ({
    dailyGift: null,
    openRevision: state.openRevision + 1
  }))
}

export function registerGiftStage(): () => void {
  useGiftStore.setState((state) => ({ stages: state.stages + 1 }))
  return () => useGiftStore.setState((state) => ({ stages: state.stages - 1 }))
}
