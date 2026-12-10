import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { items } from '@dotcraft/avatar'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ComposerGiftStack } from '../components/conversation/mascotGifts/ComposerGiftStack'
import { presentFind, registerGiftStage, useGiftStore } from '../pet/giftStore'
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
