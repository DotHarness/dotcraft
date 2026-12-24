import { create } from 'zustand'
import type { DailyGiftRoll } from './dailyCheckInModel'

interface DailyCheckInState {
  open: boolean
  lastRoll: DailyGiftRoll | null
  openDialog(): void
  closeDialog(): void
  setLastRoll(roll: DailyGiftRoll | null): void
}

export const useDailyCheckInStore = create<DailyCheckInState>((set) => ({
  open: false,
  lastRoll: null,
  openDialog() {
    set({ open: true })
  },
  closeDialog() {
    set({ open: false })
  },
  setLastRoll(roll) {
    set({ lastRoll: roll })
  }
}))
