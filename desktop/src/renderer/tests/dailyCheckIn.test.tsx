import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { itemOf, items } from '@dotcraft/avatar'
import { DEFAULT_PET_SETTINGS } from '../../shared/pet'
import { localDateKey } from '../../shared/dailyCheckIn'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ComposerGiftStack } from '../components/conversation/mascotGifts/ComposerGiftStack'
import { DAILY_CHECK_IN_OPEN_ANIMATION_MS, DailyCheckInDialog } from '../components/pet/DailyCheckInDialog'
import { rollDailyCheckInGift, rollDailyRarity } from '../pet/dailyCheckInModel'
import { useDailyCheckInStore } from '../pet/dailyCheckInStore'
import { useGiftStore } from '../pet/giftStore'
import { usePetStore } from '../pet/petStore'
import { useConversationStore } from '../stores/conversationStore'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useTransientOverlayStore } from '../stores/transientOverlayStore'
import { useUIStore } from '../stores/uiStore'

describe('daily check-in rolls', () => {
  it('follows the designed tier probabilities and floors', () => {
    expect(rollDailyRarity('standard', () => 0)).toBe('rare')
    expect(rollDailyRarity('standard', () => 0.719)).toBe('rare')
    expect(rollDailyRarity('standard', () => 0.72)).toBe('epic')
    expect(rollDailyRarity('standard', () => 0.949)).toBe('epic')
    expect(rollDailyRarity('standard', () => 0.95)).toBe('legendary')

    expect(rollDailyRarity('milestone-epic', () => 0.849)).toBe('epic')
    expect(rollDailyRarity('milestone-epic', () => 0.85)).toBe('legendary')
    expect(rollDailyRarity('milestone-legendary', () => 0)).toBe('legendary')
  })

  it('strictly prioritizes unowned items on Day 3 and Day 7 milestones and marks upgrades', () => {
    const legendaries = items.filter((item) => item.rarity === 'legendary')
    const missingOne = legendaries[legendaries.length - 1].id
    const collected = new Set(legendaries.slice(0, -1).map((item) => item.id))

    const day7 = rollDailyCheckInGift(7, collected, () => 0)
    expect(day7.itemId).toBe(missingOne)
    expect(day7.rarity).toBe('legendary')
    expect(day7.isNew).toBe(true)
    expect(day7.upgraded).toBe(false)

    const upgradedDay1 = rollDailyCheckInGift(1, new Set(), () => 0.96)
    expect(upgradedDay1.rarity).toBe('legendary')
    expect(upgradedDay1.floorRarity).toBe('rare')
    expect(upgradedDay1.upgraded).toBe(true)
  })
})

describe('daily check-in store and UI flow', () => {
  const settingsSet = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    vi.useFakeTimers()
    settingsSet.mockClear()
    Object.assign(window, {
      api: {
        ...(window.api ?? {}),
        initialLocale: 'en',
        settings: {
          ...(window.api?.settings ?? {}),
          set: settingsSet
        }
      }
    })
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    usePetStore.setState({
      settings: {
        ...DEFAULT_PET_SETTINGS,
        drops: { ...DEFAULT_PET_SETTINGS.drops, runtimeMs: 120_000, tokens: 50_000 }
      },
      hydrated: true
    })
    useDailyCheckInStore.setState({ open: false, dismissedDate: null, lastRoll: null })
    useGiftStore.setState({ gifts: [], opened: null, dropRevision: 0, openRevision: 0, stages: 0 })
    useFeatureGuideStore.setState({ settings: normalizeFeatureGuides(undefined), active: null })
    useConversationStore.setState({ turnStatus: 'idle' })
    useUIStore.setState({ settingsOpen: false })
    useTransientOverlayStore.setState({ topDepth: 0 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('persists bag, collected, and checkIn without resetting work-drop progress, and prevents double claim', () => {
    const today = localDateKey()
    const first = usePetStore.getState().claimDailyCheckIn(today, () => 0.1)
    expect(first).not.toBeNull()
    expect(first?.rarity).toBe('rare')

    const state = usePetStore.getState().settings
    expect(state.bag[first!.itemId]).toBe(1)
    expect(state.drops.collected).toContain(first!.itemId)
    expect(state.drops.runtimeMs).toBe(120_000)
    expect(state.drops.tokens).toBe(50_000)
    expect(state.checkIn).toEqual({ lastClaimedDate: today, streak: 1, lastItem: first!.itemId })

    expect(usePetStore.getState().claimDailyCheckIn(today)).toBeNull()
  })

  it('auto-opens on launch, parks a waiting gift when deferred, and reopens to claim and wear', () => {
    render(
      <LocaleProvider loadSettings={false}>
        <ComposerGiftStack />
        <DailyCheckInDialog />
      </LocaleProvider>
    )

    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Open later' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    const waitingGift = screen.getByRole('button', { name: 'Open today’s check-in gift' })
    fireEvent.click(waitingGift)
    expect(screen.getByRole('dialog')).toBeTruthy()

    const openButtons = screen.getAllByRole('button', { name: 'Open gift' })
    fireEvent.click(openButtons[openButtons.length - 1])

    act(() => {
      vi.advanceTimersByTime(DAILY_CHECK_IN_OPEN_ANIMATION_MS)
    })

    const rolled = useDailyCheckInStore.getState().lastRoll
    expect(rolled).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Wear it' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const slot = itemOf(rolled!.itemId).slot
    expect(usePetStore.getState().settings.outfit[slot]).toBe(rolled!.itemId)
  })
})
