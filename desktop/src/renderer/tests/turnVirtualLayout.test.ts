import { expect, it } from 'vitest'
import {
  computeRenderedRangeWithHysteresis,
  computeTurnVirtualLayout
} from '../components/conversation/virtualization/turnVirtualLayout'

it('keeps the mounted window stable for a small scroll and replaces it after a large jump', () => {
  const layout = computeTurnVirtualLayout({
    entries: Array.from({ length: 80 }, (_, i) => ({ key: String(i), turnId: String(i), estimatedHeightPx: 200 })),
    gapPx: 24,
    measuredHeightsByKey: {}
  })
  const viewport = { layout, distanceFromBottomPx: 4000, viewportHeightPx: 600 }
  const initial = computeRenderedRangeWithHysteresis({ ...viewport, previous: null })
  const previous = { ...viewport, turnKeys: layout.turnKeys, renderedRange: initial }
  const move = (distanceFromBottomPx: number) => computeRenderedRangeWithHysteresis({
    ...viewport, distanceFromBottomPx, previous
  })

  expect(move(4050)).toEqual(initial)
  expect(move(7500).endIndex).toBeLessThan(initial.startIndex)
})
