// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { usePetIdle } from '../components/desktopPet/usePetIdle'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('a sleeping pet ignores pointer and key activity elsewhere and wakes only when woken', () => {
  const { result } = renderHook(() => usePetIdle({ activity: 'idle', available: true, reduced: false, position: { x: 400, y: 300, size: 44 } }))
  act(() => { vi.advanceTimersByTime(300_000) })
  expect(result.current.sleeping).toBe(true)

  act(() => {
    window.dispatchEvent(new Event('pointermove'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    window.dispatchEvent(new Event('pointerdown'))
  })
  act(() => { vi.advanceTimersByTime(1_000) })
  expect(result.current.sleeping).toBe(true)

  act(() => result.current.wake())
  expect(result.current.sleeping).toBe(false)
})
