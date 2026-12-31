import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WINDOW_HIDDEN_ATTR,
  WINDOW_UNFOCUSED_ATTR,
  isWindowFocused,
  observeWindowFocus,
  subscribeWindowFocus
} from '../utils/windowFocus'

describe('observeWindowFocus', () => {
  const originalApi = window.api

  afterEach(() => {
    document.documentElement.removeAttribute(WINDOW_HIDDEN_ATTR)
    document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTR)
    document.documentElement.removeAttribute('data-desktop-pet-window')
    Object.defineProperty(window, 'api', { value: originalApi, configurable: true, writable: true })
  })

  it('distinguishes iframe focus, visible window blur and hiding or restoring without focus', async () => {
    let emit: ((state: { focused: boolean; visible: boolean; minimized: boolean }) => void) | undefined
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        window: {
          getVisibilityState: vi.fn().mockResolvedValue({ focused: true, visible: true, minimized: false }),
          onVisibilityChanged: vi.fn((cb: typeof emit) => {
            emit = cb
            return () => { emit = undefined }
          })
        }
      }
    })

    const seen: boolean[] = []
    const unsub = subscribeWindowFocus((focused) => seen.push(focused))
    const stop = observeWindowFocus()
    await Promise.resolve()

    window.dispatchEvent(new Event('blur'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(false)
    expect(isWindowFocused()).toBe(true)

    emit?.({ focused: false, visible: true, minimized: false })
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(true)
    expect(isWindowFocused()).toBe(false)
    expect(document.documentElement.hasAttribute(WINDOW_HIDDEN_ATTR)).toBe(false)

    emit?.({ focused: false, visible: true, minimized: true })
    expect(document.documentElement.hasAttribute(WINDOW_HIDDEN_ATTR)).toBe(true)
    emit?.({ focused: false, visible: true, minimized: false })
    expect(document.documentElement.hasAttribute(WINDOW_HIDDEN_ATTR)).toBe(false)

    emit?.({ focused: false, visible: false, minimized: false })
    expect(document.documentElement.hasAttribute(WINDOW_HIDDEN_ATTR)).toBe(true)
    emit?.({ focused: true, visible: true, minimized: false })
    expect(document.documentElement.hasAttribute(WINDOW_HIDDEN_ATTR)).toBe(false)
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(false)
    expect(isWindowFocused()).toBe(true)
    expect(seen).toEqual([false, true])

    stop()
    unsub()
  })

  it('falls back to DOM focus/blur when native window visibility is unavailable', () => {
    Object.defineProperty(window, 'api', { value: undefined, configurable: true, writable: true })
    const stop = observeWindowFocus()

    window.dispatchEvent(new Event('blur'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(true)

    window.dispatchEvent(new Event('focus'))
    expect(document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)).toBe(false)

    stop()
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
