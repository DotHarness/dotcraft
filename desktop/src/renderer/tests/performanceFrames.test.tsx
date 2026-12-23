import { afterEach, expect, it, vi } from 'vitest'
import type { FrameReading } from '../../shared/performanceReadout'
import { watchFrames } from '../components/layout/performanceFrames'

afterEach(() => vi.restoreAllMocks())

it('reports the slowest frame of a second and never counts hidden time', () => {
  let pending: FrameRequestCallback | null = null
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { pending = callback; return 1 })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { pending = null })
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const frame = (now: number): void => pending?.(now)
  const readings: FrameReading[] = []
  const stop = watchFrames((reading) => readings.push(reading))

  for (let now = 0; now <= 900; now += 100) frame(now)
  frame(1_100)
  expect(readings).toEqual([{ fps: 9, longestFrameMs: 200 }])

  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(pending).toBeNull()
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  for (let now = 60_000; now <= 61_000; now += 100) frame(now)
  expect(readings).toHaveLength(2)
  expect(readings[1]).toEqual({ fps: 10, longestFrameMs: 100 })

  stop()
  expect(pending).toBeNull()
})
