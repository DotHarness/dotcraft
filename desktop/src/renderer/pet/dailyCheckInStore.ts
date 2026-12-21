import { create } from 'zustand'
import type { DailyGiftRoll } from './dailyCheckInModel'

interface DailyCheckInState {
  open: boolean
  dismissedDate: string | null
  lastRoll: DailyGiftRoll | null
  requestAutoOpen(todayKey: string): void
  openDialog(): void
  closeDialog(todayKey: string, defer: boolean): void
  setLastRoll(roll: DailyGiftRoll | null): void
}

export const useDailyCheckInStore = create<DailyCheckInState>((set, get) => ({
  open: false,
  dismissedDate: null,
  lastRoll: null,
  requestAutoOpen(todayKey) {
    const state = get()
    if (state.open || state.dismissedDate === todayKey) return
    set({ open: true })
  },
  openDialog() {
    set({ open: true })
  },
  closeDialog(todayKey, defer) {
    set((state) => ({
      open: false,
      dismissedDate: defer ? todayKey : state.dismissedDate
    }))
  },
  setLastRoll(roll) {
    set({ lastRoll: roll })
  }
}))
