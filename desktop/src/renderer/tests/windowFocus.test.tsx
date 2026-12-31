import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WINDOW_UNFOCUSED_ATTR,
  observeWindowFocus,
  subscribeWindowFocus
} from '../utils/windowFocus'

describe('observeWindowFocus', () => {
  afterEach(() => {
    document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTR)
    document.documentElement.removeAttribute('data-desktop-pet-window')
  })

  it('toggles data-window-unfocused and notifies subscribers on blur and focus', () => {
    const seen: boolean[] = []
    const unsub = subscribeWindowFocus((focused) => seen.push(focused))
    const stop = observeWindowFocus()

    window.dispatchEvent(new Event('blur'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(true)

    window.dispatchEvent(new Event('focus'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(false)
    expect(seen).toEqual([false, true])

    stop()
    unsub()
  })

  it('never marks a detached desktop pet window as unfocused', () => {
    document.documentElement.setAttribute('data-desktop-pet-window', '')
    const spy = vi.fn()
    const unsub = subscribeWindowFocus(spy)
    const stop = observeWindowFocus()

    window.dispatchEvent(new Event('blur'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(false)
    expect(spy).not.toHaveBeenCalled()

    stop()
    unsub()
  })
})
