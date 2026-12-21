import type { ItemId, Rarity } from '@dotcraft/avatar'
import type { PetCheckInProgress } from './pet'

export const DAILY_CYCLE_LENGTH = 7

export type DailyDayTier = 'standard' | 'milestone-epic' | 'milestone-legendary'

export const DAILY_CHECK_IN_WEIGHTS: Record<DailyDayTier, Record<Rarity, number>> = {
  standard: { common: 0, uncommon: 0, rare: 72, epic: 23, legendary: 5 },
  'milestone-epic': { common: 0, uncommon: 0, rare: 0, epic: 85, legendary: 15 },
  'milestone-legendary': { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 100 }
}

export interface DailyDaySlot {
  day: number
  tier: DailyDayTier
  floorRarity: Rarity
}

export const DAILY_CYCLE_DAYS: readonly DailyDaySlot[] = Array.from({ length: DAILY_CYCLE_LENGTH }, (_, index) => {
  const day = index + 1
  if (day === 7) return { day, tier: 'milestone-legendary', floorRarity: 'legendary' }
  if (day === 3) return { day, tier: 'milestone-epic', floorRarity: 'epic' }
  return { day, tier: 'standard', floorRarity: 'rare' }
})

export function daySlotOf(day: number): DailyDaySlot {
  const clamped = Math.max(1, Math.min(DAILY_CYCLE_LENGTH, Math.round(day)))
  return DAILY_CYCLE_DAYS[clamped - 1]
}

export function localDateKey(now: Date = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function previousDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  return localDateKey(new Date(year, month - 1, day - 1))
}

export interface DailyCheckInStatus {
  claimedToday: boolean
  day: number
  tier: DailyDayTier
  floorRarity: Rarity
  todayItem: ItemId | null
}

export function resolveDailyCheckInStatus(progress: PetCheckInProgress, todayKey: string): DailyCheckInStatus {
  if (progress.lastClaimedDate === todayKey && progress.streak > 0) {
    const slot = daySlotOf(progress.streak)
    return {
      claimedToday: true,
      day: slot.day,
      tier: slot.tier,
      floorRarity: slot.floorRarity,
      todayItem: progress.lastItem
    }
  }
  const consecutive =
    progress.lastClaimedDate === previousDateKey(todayKey) &&
    progress.streak >= 1 &&
    progress.streak < DAILY_CYCLE_LENGTH
  const slot = daySlotOf(consecutive ? progress.streak + 1 : 1)
  return {
    claimedToday: false,
    day: slot.day,
    tier: slot.tier,
    floorRarity: slot.floorRarity,
    todayItem: null
  }
}
