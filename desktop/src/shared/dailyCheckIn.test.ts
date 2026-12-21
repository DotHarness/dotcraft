import { describe, expect, it } from 'vitest'
import { DEFAULT_PET_SETTINGS } from './pet'
import { localDateKey, previousDateKey, resolveDailyCheckInStatus } from './dailyCheckIn'

describe('dailyCheckIn date helpers', () => {
  it('formats local dates and computes previous calendar days across month and year boundaries', () => {
    expect(localDateKey(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(previousDateKey('2026-01-01')).toBe('2025-12-31')
    expect(previousDateKey('2024-03-01')).toBe('2024-02-29')
  })
})

describe('resolveDailyCheckInStatus', () => {
  it('starts at Day 1 for a fresh pet', () => {
    expect(resolveDailyCheckInStatus(DEFAULT_PET_SETTINGS.checkIn, '2026-12-22')).toEqual({
      claimedToday: false,
      day: 1,
      tier: 'standard',
      floorRarity: 'rare',
      todayItem: null
    })
  })

  it('advances consecutive streaks through Day 3 Epic+ and Day 7 Legendary, then restarts at Day 1', () => {
    expect(resolveDailyCheckInStatus(
      { lastClaimedDate: '2026-12-21', streak: 2, lastItem: 'crown' },
      '2026-12-22'
    )).toEqual({
      claimedToday: false,
      day: 3,
      tier: 'milestone-epic',
      floorRarity: 'epic',
      todayItem: null
    })

    expect(resolveDailyCheckInStatus(
      { lastClaimedDate: '2026-12-21', streak: 6, lastItem: 'crown' },
      '2026-12-22'
    )).toEqual({
      claimedToday: false,
      day: 7,
      tier: 'milestone-legendary',
      floorRarity: 'legendary',
      todayItem: null
    })

    expect(resolveDailyCheckInStatus(
      { lastClaimedDate: '2026-12-21', streak: 7, lastItem: 'crown' },
      '2026-12-22'
    )).toMatchObject({ claimedToday: false, day: 1, tier: 'standard', floorRarity: 'rare' })
  })

  it('resets to Day 1 after a missed day and reports claimedToday on the same day', () => {
    expect(resolveDailyCheckInStatus(
      { lastClaimedDate: '2026-12-19', streak: 5, lastItem: 'crown' },
      '2026-12-22'
    )).toMatchObject({ claimedToday: false, day: 1, tier: 'standard' })

    expect(resolveDailyCheckInStatus(
      { lastClaimedDate: '2026-12-22', streak: 3, lastItem: 'crown' },
      '2026-12-22'
    )).toEqual({
      claimedToday: true,
      day: 3,
      tier: 'milestone-epic',
      floorRarity: 'epic',
      todayItem: 'crown'
    })
  })
})
