import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { items } from '@dotcraft/avatar'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ComposerGiftStack } from '../components/conversation/mascotGifts/ComposerGiftStack'
import { DEFAULT_PET_SETTINGS } from '../../shared/pet'
import { COLLECT_DELAY_MS, COLLECT_DURATION_MS, presentFind, registerGiftStage, useGiftStore } from '../pet/giftStore'
import { usePetStore } from '../pet/petStore'
import { useToastStore } from '../stores/toastStore'

const ITEM = items[0].id

function renderGiftStack(tick = 0) {
  return render(
    <LocaleProvider loadSettings={false}>
      <div data-tick={tick}>
        <ComposerGiftStack />
      </div>
    </LocaleProvider>
  )
}

beforeEach(() => {
  useGiftStore.setState({ gifts: [], opened: null, dropRevision: 0, openRevision: 0, stages: 0 })
  useToastStore.setState({ toasts: [] })
  usePetStore.setState({ settings: DEFAULT_PET_SETTINGS })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('find gifts', () => {
  it('announces a find with the toast when no composer mascot can hold the gift', () => {
    presentFind(ITEM)
    expect(useGiftStore.getState().gifts).toHaveLength(0)
    expect(useGiftStore.getState().dropRevision).toBe(0)
    expect(useToastStore.getState().toasts.map((toast) => toast.key)).toEqual(['pet-find'])
  })

  it('keeps finds as unopened gifts while a mascot is mounted, and opening one reveals it', () => {
    const unregister = registerGiftStage()
    presentFind(ITEM)
    presentFind(ITEM)
    const [first, second] = useGiftStore.getState().gifts
    expect(useToastStore.getState().toasts).toHaveLength(0)
    expect(useGiftStore.getState().dropRevision).toBe(2)

    useGiftStore.getState().open(first.key)
    expect(useGiftStore.getState()).toMatchObject({ gifts: [second], opened: first, openRevision: 1 })

    unregister()
    presentFind(ITEM)
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  describe('with automatic pickup', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      usePetStore.setState({ settings: { ...DEFAULT_PET_SETTINGS, autoCollect: true } })
    })

    it('drops the gift, then collects and announces it even after the mascot unmounts', () => {
      const unregister = registerGiftStage()
      presentFind(ITEM)
      expect(useGiftStore.getState().gifts).toHaveLength(1)
      expect(useToastStore.getState().toasts).toHaveLength(0)

      unregister()
      vi.advanceTimersByTime(COLLECT_DELAY_MS + COLLECT_DURATION_MS)
      expect(useGiftStore.getState().gifts).toHaveLength(0)
      expect(useToastStore.getState().toasts.map((toast) => toast.key)).toEqual(['pet-find'])
    })

    it('does not announce a gift the person opened first', () => {
      registerGiftStage()
      presentFind(ITEM)
      useGiftStore.getState().open(useGiftStore.getState().gifts[0].key)
      vi.advanceTimersByTime(COLLECT_DELAY_MS + COLLECT_DURATION_MS)
      expect(useGiftStore.getState().opened?.id).toBe(ITEM)
      expect(useToastStore.getState().toasts).toHaveLength(0)
    })
  })

  it('keeps the drop animation running across parent re-renders until settled and never replays settled gifts', () => {
    vi.useFakeTimers()
    const view = renderGiftStack(0)

    act(() => {
      presentFind(ITEM)
    })

    const button = screen.getByRole('button')
    expect(button.getAttribute('data-arriving')).toBe('true')

    for (let tick = 1; tick <= 2; tick++) {
      act(() => {
        vi.advanceTimersByTime(100)
      })
      view.rerender(
        <LocaleProvider loadSettings={false}>
          <div data-tick={tick}>
            <ComposerGiftStack />
          </div>
        </LocaleProvider>
      )
    }
    expect(screen.getByRole('button').getAttribute('data-arriving')).toBe('true')

    act(() => {
      vi.advanceTimersByTime(1200)
    })
    expect(screen.getByRole('button').getAttribute('data-arriving')).toBeNull()

    view.unmount()
    renderGiftStack(0)
    expect(screen.getByRole('button').getAttribute('data-arriving')).toBeNull()
  })
})
