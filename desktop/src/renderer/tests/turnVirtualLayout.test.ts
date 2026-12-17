import { describe, expect, it } from 'vitest'
import {
  computeRenderedRangeWithHysteresis,
  computeTurnVirtualLayout,
  distanceForTurnAlignment,
  type TurnVirtualEntry
} from '../components/conversation/virtualization/turnVirtualLayout'

function makeEntries(count: number, estimatedHeightPx?: number): TurnVirtualEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `turn-${index}`,
    turnId: `turn-${index}`,
    estimatedHeightPx
  }))
}

describe('turnVirtualLayout', () => {
  it('computes cumulative top offsets and total height with measured overrides and gaps', () => {
    const entries = makeEntries(4, 100)
    const layout = computeTurnVirtualLayout({
      entries,
      gapPx: 20,
      measuredHeightsByKey: { 'turn-1': 300 }
    })

    expect(layout.heightsPx).toEqual([100, 300, 100, 100])
    expect(layout.topOffsetsPx).toEqual([0, 120, 440, 560])
    expect(layout.totalHeightPx).toBe(660)
  })

  it('bounds the rendered window and preserves hysteresis across small scroll movements', () => {
    const entries = makeEntries(80, 200)
    const layout = computeTurnVirtualLayout({
      entries,
      gapPx: 24,
      measuredHeightsByKey: {}
    })

    const initial = computeRenderedRangeWithHysteresis({
      layout,
      distanceFromBottomPx: 4000,
      viewportHeightPx: 600,
      previous: null
    })

    expect(initial.endIndex - initial.startIndex).toBeLessThan(25)
    expect(initial.startIndex).toBeGreaterThan(0)
    expect(initial.endIndex).toBeLessThan(80)

    const smallShift = computeRenderedRangeWithHysteresis({
      layout,
      distanceFromBottomPx: 4050,
      viewportHeightPx: 600,
      previous: {
        turnKeys: layout.turnKeys,
        renderedRange: initial,
        distanceFromBottomPx: 4000,
        viewportHeightPx: 600
      }
    })

    expect(smallShift).toEqual(initial)

    const largeShift = computeRenderedRangeWithHysteresis({
      layout,
      distanceFromBottomPx: 7500,
      viewportHeightPx: 600,
      previous: {
        turnKeys: layout.turnKeys,
        renderedRange: initial,
        distanceFromBottomPx: 4000,
        viewportHeightPx: 600
      }
    })

    expect(largeShift.startIndex).toBeLessThan(initial.startIndex)
  })

  it('keeps at least 960px overscan so history gaps within prefetch distance mount in time', () => {
    const entries = makeEntries(40, 200)
    const layout = computeTurnVirtualLayout({
      entries,
      gapPx: 0,
      measuredHeightsByKey: {}
    })

    const range = computeRenderedRangeWithHysteresis({
      layout,
      distanceFromBottomPx: 4000,
      viewportHeightPx: 600,
      previous: null
    })

    const viewTop = layout.totalHeightPx - 4000 - 600
    const viewBottom = layout.totalHeightPx - 4000
    const renderedTop = layout.topOffsetsPx[range.startIndex]!
    const renderedBottom = layout.topOffsetsPx[range.endIndex - 1]! + layout.heightsPx[range.endIndex - 1]!

    expect(viewTop - renderedTop).toBeGreaterThanOrEqual(960)
    expect(renderedBottom - viewBottom).toBeGreaterThanOrEqual(960)
  })

  it('computes alignment distance for jumping to an off-screen turn', () => {
    const entries = makeEntries(20, 200)
    const layout = computeTurnVirtualLayout({
      entries,
      gapPx: 0,
      measuredHeightsByKey: {}
    })

    expect(distanceForTurnAlignment({
      layout,
      turnKey: 'turn-5',
      viewportHeightPx: 600,
      align: 'start'
    })).toBe(2400)

    expect(distanceForTurnAlignment({
      layout,
      turnKey: 'turn-5',
      viewportHeightPx: 600,
      align: 'center'
    })).toBe(2600)
  })
})
