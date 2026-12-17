const DEFAULT_ESTIMATED_TURN_HEIGHT_PX = 280

export interface TurnVirtualEntry {
  readonly key: string
  readonly turnId: string
  readonly estimatedHeightPx?: number
}

export interface TurnVirtualLayout {
  readonly turnKeys: readonly string[]
  readonly turnIndexByKey: ReadonlyMap<string, number>
  readonly topOffsetsPx: readonly number[]
  readonly heightsPx: readonly number[]
  readonly totalHeightPx: number
}

export interface TurnVirtualRange {
  readonly startIndex: number
  readonly endIndex: number
}

export interface TurnVirtualWindowState {
  readonly turnKeys: readonly string[]
  readonly renderedRange: TurnVirtualRange
  readonly distanceFromBottomPx: number
  readonly viewportHeightPx: number
}

export function computeTurnVirtualLayout({
  entries,
  gapPx,
  measuredHeightsByKey
}: {
  entries: readonly TurnVirtualEntry[]
  gapPx: number
  measuredHeightsByKey: Readonly<Record<string, number>>
}): TurnVirtualLayout {
  const turnKeys: string[] = []
  const turnIndexByKey = new Map<string, number>()
  const topOffsetsPx: number[] = []
  const heightsPx: number[] = []

  let cursor = 0
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const measured = Object.prototype.hasOwnProperty.call(measuredHeightsByKey, entry.key)
      ? measuredHeightsByKey[entry.key]
      : undefined
    const height = Math.max(0, measured ?? entry.estimatedHeightPx ?? DEFAULT_ESTIMATED_TURN_HEIGHT_PX)
    if (i > 0) cursor += gapPx
    turnIndexByKey.set(entry.key, i)
    turnKeys.push(entry.key)
    topOffsetsPx.push(cursor)
    heightsPx.push(height)
    cursor += height
  }

  return {
    turnKeys,
    turnIndexByKey,
    topOffsetsPx,
    heightsPx,
    totalHeightPx: cursor
  }
}

function distanceFromBottomOfRowBottom(layout: TurnVirtualLayout, index: number): number {
  return layout.totalHeightPx - (layout.topOffsetsPx[index] ?? 0) - (layout.heightsPx[index] ?? 0)
}

function distanceFromBottomOfRowTop(layout: TurnVirtualLayout, index: number): number {
  return distanceFromBottomOfRowBottom(layout, index) + (layout.heightsPx[index] ?? 0)
}

function binarySearchFirst(length: number, predicate: (index: number) => boolean): number {
  let lo = 0
  let hi = length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (predicate(mid)) hi = mid
    else lo = mid + 1
  }
  return lo
}

function computeVisibleRange({
  layout,
  distanceFromBottomPx,
  viewportHeightPx,
  overscanCount,
  overscanPx
}: {
  layout: TurnVirtualLayout
  distanceFromBottomPx: number
  viewportHeightPx: number
  overscanCount: number
  overscanPx: number
}): TurnVirtualRange {
  const count = layout.turnKeys.length
  const clampedDist = Math.min(Math.max(0, distanceFromBottomPx), layout.totalHeightPx)
  const lowDist = Math.max(0, clampedDist - overscanPx)
  const highDist = Math.min(clampedDist + Math.max(0, viewportHeightPx) + overscanPx, layout.totalHeightPx)

  const firstVisible = binarySearchFirst(count, (i) => distanceFromBottomOfRowBottom(layout, i) < highDist)
  const firstBelow = binarySearchFirst(count, (i) => distanceFromBottomOfRowTop(layout, i) <= lowDist)

  return {
    startIndex: Math.max(0, firstVisible - overscanCount),
    endIndex: Math.min(count, Math.max(firstBelow, firstVisible + 1) + overscanCount)
  }
}

export function sameTurnKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function computeRenderedRangeWithHysteresis({
  layout,
  distanceFromBottomPx,
  viewportHeightPx,
  previous
}: {
  layout: TurnVirtualLayout
  distanceFromBottomPx: number
  viewportHeightPx: number
  previous: TurnVirtualWindowState | null
}): TurnVirtualRange {
  const count = layout.turnKeys.length
  if (count === 0) return { startIndex: 0, endIndex: 0 }
  if (viewportHeightPx <= 0) return { startIndex: 0, endIndex: count }

  const clampedDist = Math.min(Math.max(0, distanceFromBottomPx), layout.totalHeightPx)
  const prevRange = previous && sameTurnKeys(previous.turnKeys, layout.turnKeys)
    ? previous.renderedRange
    : null
  const jumpingToBottom = clampedDist === 0 &&
    previous !== null &&
    previous.distanceFromBottomPx > 2 * viewportHeightPx &&
    previous.renderedRange.endIndex < count

  // Keep overscan wider than GAP_PREFETCH_DISTANCE_PX (800px) so history gaps mount before prefetch distance.
  const baseOverscanPx = Math.max(viewportHeightPx, 960)
  const outer = computeVisibleRange({
    layout,
    distanceFromBottomPx: clampedDist,
    viewportHeightPx,
    overscanCount: 1,
    overscanPx: jumpingToBottom ? Math.max(2 * viewportHeightPx, baseOverscanPx) : baseOverscanPx
  })
  const inner = computeVisibleRange({
    layout,
    distanceFromBottomPx: clampedDist,
    viewportHeightPx,
    overscanCount: 1,
    overscanPx: Math.round(viewportHeightPx * 0.5)
  })

  if (
    prevRange !== null &&
    prevRange.startIndex <= inner.startIndex &&
    prevRange.endIndex >= inner.endIndex
  ) {
    return {
      startIndex: Math.max(prevRange.startIndex, outer.startIndex),
      endIndex: Math.min(prevRange.endIndex, outer.endIndex)
    }
  }

  return outer
}

export function distanceForTurnAlignment({
  layout,
  turnKey,
  viewportHeightPx,
  align = 'start'
}: {
  layout: TurnVirtualLayout
  turnKey: string
  viewportHeightPx: number
  align?: 'start' | 'center'
}): number | null {
  const index = layout.turnIndexByKey.get(turnKey)
  if (index === undefined) return null
  const rowBottomDist = distanceFromBottomOfRowBottom(layout, index)
  const rowHeight = layout.heightsPx[index] ?? 0
  if (align === 'center') {
    return Math.max(0, rowBottomDist - viewportHeightPx / 2 + rowHeight / 2)
  }
  const rowTopDist = rowBottomDist + rowHeight
  return Math.max(0, rowTopDist - viewportHeightPx)
}
