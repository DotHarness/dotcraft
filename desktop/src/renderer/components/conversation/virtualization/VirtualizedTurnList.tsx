import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type Ref
} from 'react'
import type { TranscriptScrollController } from '../../../hooks/useAutoScroll'
import {
  computeRenderedRangeWithHysteresis,
  computeTurnVirtualLayout,
  distanceForTurnAlignment,
  sameTurnKeys,
  type TurnVirtualEntry,
  type TurnVirtualLayout,
  type TurnVirtualRange,
  type TurnVirtualWindowState
} from './turnVirtualLayout'

const DEFAULT_GAP_PX = 24
const HEIGHT_EPSILON_PX = 0.5
const WIDTH_BUCKET_PX = 16
const MAX_CACHED_THREADS = 30
const REVEAL_TIMEOUT_MS = 1500

interface CachedThreadHeights {
  widthBucket: number
  heights: Record<string, number>
}

const threadHeightCache = new Map<string, CachedThreadHeights>()

function readCachedEntry(cacheKey: string | undefined): CachedThreadHeights | null {
  if (!cacheKey) return null
  const cached = threadHeightCache.get(cacheKey)
  if (!cached) return null
  threadHeightCache.delete(cacheKey)
  threadHeightCache.set(cacheKey, cached)
  return cached
}

function writeCachedHeights(cacheKey: string | undefined, widthBucket: number, heights: Record<string, number>): void {
  if (!cacheKey || widthBucket <= 0) return
  threadHeightCache.delete(cacheKey)
  threadHeightCache.set(cacheKey, { widthBucket, heights: { ...heights } })
  while (threadHeightCache.size > MAX_CACHED_THREADS) {
    const oldest = threadHeightCache.keys().next().value
    if (oldest === undefined) break
    threadHeightCache.delete(oldest)
  }
}

export interface ScrollToTurnOptions {
  align?: 'start' | 'center'
  behavior?: ScrollBehavior
}

export interface VirtualizedTurnListHandle {
  scrollToTurn: (turnId: string, options?: ScrollToTurnOptions) => Promise<HTMLElement | null>
}

interface VirtualizedTurnListProps<TEntry extends TurnVirtualEntry> {
  cacheKey?: string
  entries: readonly TEntry[]
  scrollController: TranscriptScrollController
  renderEntry: (entry: TEntry, index: number) => ReactNode
  handleRef?: Ref<VirtualizedTurnListHandle>
}

interface AnchorSnapshot {
  key: string
  viewportTop: number
  scrollTop: number
}

function rowVisibleRect(el: HTMLElement): DOMRect {
  const rect = el.getBoundingClientRect()
  if (rect.height > 0) return rect
  const shell = el.querySelector<HTMLElement>('[data-turn-id]')
  return shell ? shell.getBoundingClientRect() : rect
}

function captureVisibleAnchor(
  scrollEl: HTMLElement | null,
  rowElements: ReadonlyMap<string, HTMLElement>,
  layout: TurnVirtualLayout,
  range: TurnVirtualRange
): AnchorSnapshot | null {
  if (!scrollEl) return null
  const viewRect = scrollEl.getBoundingClientRect()
  const viewTop = viewRect.top
  const viewBottom = viewRect.bottom
  const start = Math.max(0, range.startIndex)
  const end = Math.min(layout.turnKeys.length, range.endIndex)
  if (start > 0) {
    const firstEl = rowElements.get(layout.turnKeys[start])
    if (firstEl && rowVisibleRect(firstEl).top > viewTop + 2) {
      return null
    }
  }
  for (let i = start; i < end; i++) {
    const key = layout.turnKeys[i]
    const el = rowElements.get(key)
    if (!el) continue
    const rect = rowVisibleRect(el)
    if (rect.height > 0 && rect.bottom > viewTop + 1 && rect.top < viewBottom - 1) {
      return {
        key,
        viewportTop: rect.top - viewTop,
        scrollTop: scrollEl.scrollTop
      }
    }
  }
  return null
}

function readBlockGapPx(element: HTMLElement | null): number {
  if (!element) return 0
  const style = getComputedStyle(element)
  if (style.display !== 'flex' && style.display !== 'grid') return 0
  const raw = style.rowGap || style.gap || style.getPropertyValue('--conversation-block-gap')
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_GAP_PX
}

export function VirtualizedTurnList<TEntry extends TurnVirtualEntry>({
  cacheKey,
  entries,
  scrollController,
  renderEntry,
  handleRef
}: VirtualizedTurnListProps<TEntry>): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const rowElementsRef = useRef<Map<string, HTMLElement>>(new Map())
  const rowKeysByElementRef = useRef<Map<Element, string>>(new Map())
  const rowObserverRef = useRef<ResizeObserver | null>(null)
  const widthBucketRef = useRef(0)
  const [gapPx, setGapPx] = useState(0)
  const [viewportHeightPx, setViewportHeightPx] = useState(() => scrollController.getScrollElement()?.clientHeight ?? 0)
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>(() => {
    const cached = readCachedEntry(cacheKey)
    const scrollEl = scrollController.getScrollElement()
    const bucket = scrollEl && scrollEl.clientWidth > 0 ? Math.round(scrollEl.clientWidth / WIDTH_BUCKET_PX) : 0
    if (!cached || (bucket > 0 && cached.widthBucket !== bucket)) {
      widthBucketRef.current = bucket
      return {}
    }
    widthBucketRef.current = cached.widthBucket
    return { ...cached.heights }
  })
  const measuredHeightsRef = useRef(measuredHeights)
  measuredHeightsRef.current = measuredHeights

  const layout = useMemo(
    () => computeTurnVirtualLayout({ entries, gapPx, measuredHeightsByKey: measuredHeights }),
    [entries, gapPx, measuredHeights]
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const anchorSnapshotRef = useRef<AnchorSnapshot | null>(null)
  const pendingBottomPinRef = useRef(false)
  const layoutMeasurePassRef = useRef(0)

  const [windowState, setWindowState] = useState<TurnVirtualWindowState>(() => {
    const initialDist = scrollController.isFollowingBottom() ? 0 : scrollController.getDistanceFromBottom()
    const initialRange = computeRenderedRangeWithHysteresis({
      layout,
      distanceFromBottomPx: initialDist,
      viewportHeightPx,
      previous: null
    })
    return {
      turnKeys: layout.turnKeys,
      renderedRange: initialRange,
      distanceFromBottomPx: initialDist,
      viewportHeightPx
    }
  })
  const windowStateRef = useRef(windowState)
  windowStateRef.current = windowState

  const virtualizing = viewportHeightPx > 0
  let effectiveStart = windowState.renderedRange.startIndex
  let effectiveEnd = windowState.renderedRange.endIndex
  if (virtualizing && !sameTurnKeys(windowState.turnKeys, layout.turnKeys)) {
    const refKey = anchorSnapshotRef.current?.key ?? windowState.turnKeys[effectiveStart]
    const prevIdx = refKey !== undefined ? windowState.turnKeys.indexOf(refKey) : -1
    const nextIdx = refKey !== undefined ? layout.turnIndexByKey.get(refKey) : undefined
    if (prevIdx >= 0 && nextIdx !== undefined) {
      const shift = nextIdx - prevIdx
      effectiveStart = Math.max(0, Math.min(entries.length, effectiveStart + shift))
      effectiveEnd = Math.max(effectiveStart, Math.min(entries.length, effectiveEnd + shift))
    }
  }
  const startIndex = virtualizing ? Math.min(effectiveStart, entries.length) : 0
  const endIndex = virtualizing ? Math.min(effectiveEnd, entries.length) : entries.length

  const refreshAnchorSnapshot = useCallback((activeLayout = layoutRef.current, activeRange = windowStateRef.current.renderedRange) => {
    anchorSnapshotRef.current = captureVisibleAnchor(
      scrollController.getScrollElement(),
      rowElementsRef.current,
      activeLayout,
      activeRange
    )
  }, [scrollController])

  const syncWindow = useCallback((distanceFromBottomPx: number, nextViewportHeightPx: number, nextLayout = layoutRef.current) => {
    setViewportHeightPx((prev) => (Math.abs(prev - nextViewportHeightPx) > 0.5 ? nextViewportHeightPx : prev))
    const current = windowStateRef.current
    const nextRange = computeRenderedRangeWithHysteresis({
      layout: nextLayout,
      distanceFromBottomPx,
      viewportHeightPx: nextViewportHeightPx,
      previous: current
    })
    if (
      sameTurnKeys(current.turnKeys, nextLayout.turnKeys) &&
      current.renderedRange.startIndex === nextRange.startIndex &&
      current.renderedRange.endIndex === nextRange.endIndex &&
      Math.abs(current.viewportHeightPx - nextViewportHeightPx) <= 0.5
    ) {
      windowStateRef.current = {
        ...current,
        distanceFromBottomPx
      }
      refreshAnchorSnapshot(nextLayout, current.renderedRange)
      return
    }
    refreshAnchorSnapshot(nextLayout, current.renderedRange)
    const nextState: TurnVirtualWindowState = {
      turnKeys: nextLayout.turnKeys,
      renderedRange: nextRange,
      distanceFromBottomPx,
      viewportHeightPx: nextViewportHeightPx
    }
    windowStateRef.current = nextState
    setWindowState(nextState)
  }, [refreshAnchorSnapshot])

  const applyMeasuredBatch = useCallback((updates: ReadonlyMap<string, number>) => {
    if (updates.size === 0) return
    const currentHeights = measuredHeightsRef.current
    let changed = false
    let nextHeights = currentHeights
    for (const [key, height] of updates) {
      if (height <= 0) continue
      const prev = currentHeights[key]
      if (prev === undefined || Math.abs(prev - height) > HEIGHT_EPSILON_PX) {
        if (!changed) {
          nextHeights = { ...currentHeights }
          changed = true
        }
        nextHeights[key] = height
      }
    }
    if (!changed) return

    if (!scrollController.isHeld() && scrollController.isFollowingBottom()) {
      pendingBottomPinRef.current = true
    }

    measuredHeightsRef.current = nextHeights
    layoutRef.current = computeTurnVirtualLayout({
      entries,
      gapPx,
      measuredHeightsByKey: nextHeights
    })
    writeCachedHeights(cacheKey, widthBucketRef.current, nextHeights)
    setMeasuredHeights(nextHeights)
  }, [cacheKey, entries, gapPx, scrollController])

  const measureMountedRows = useCallback(() => {
    const updates = new Map<string, number>()
    for (const [key, el] of rowElementsRef.current) {
      let height = el.getBoundingClientRect().height
      if (height <= 0) {
        for (const child of el.children) {
          height += child.getBoundingClientRect().height
        }
      }
      if (height > 0) updates.set(key, height)
    }
    applyMeasuredBatch(updates)
  }, [applyMeasuredBatch])

  useLayoutEffect(() => {
    const scrollEl = scrollController.getScrollElement()
    if (scrollEl) {
      const measuredGap = readBlockGapPx(containerRef.current?.parentElement ?? scrollEl)
      if (measuredGap !== gapPx) setGapPx(measuredGap)
      syncWindow(
        scrollController.isFollowingBottom() ? 0 : scrollController.getDistanceFromBottom(),
        scrollEl.clientHeight
      )
    }
    return scrollController.subscribeScroll((distance, nextViewportHeight) => {
      layoutMeasurePassRef.current = 0
      syncWindow(distance, nextViewportHeight)
    })
  }, [gapPx, scrollController, syncWindow])

  useEffect(() => {
    const node = containerRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const width = node.clientWidth
      if (width <= 0) return
      const nextBucket = Math.round(width / WIDTH_BUCKET_PX)
      if (widthBucketRef.current === 0) {
        widthBucketRef.current = nextBucket
        const cached = readCachedEntry(cacheKey)
        if (cached && cached.widthBucket === nextBucket) {
          const merged = { ...cached.heights, ...measuredHeightsRef.current }
          measuredHeightsRef.current = merged
          setMeasuredHeights(merged)
        }
        return
      }
      if (nextBucket === widthBucketRef.current) return
      widthBucketRef.current = nextBucket
      const fresh: Record<string, number> = {}
      for (const [key, el] of rowElementsRef.current) {
        const height = el.getBoundingClientRect().height
        if (height > 0) fresh[key] = height
      }
      if (!scrollController.isHeld() && scrollController.isFollowingBottom()) {
        pendingBottomPinRef.current = true
      }
      measuredHeightsRef.current = fresh
      writeCachedHeights(cacheKey, nextBucket, fresh)
      setMeasuredHeights(fresh)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [cacheKey, scrollController])

  const ensureRowObserver = useCallback((): ResizeObserver | null => {
    if (typeof ResizeObserver === 'undefined') return null
    if (rowObserverRef.current === null) {
      rowObserverRef.current = new ResizeObserver((records) => {
        const updates = new Map<string, number>()
        for (const record of records) {
          const key = rowKeysByElementRef.current.get(record.target)
          if (!key) continue
          const height = record.target.getBoundingClientRect().height
          if (height > 0) updates.set(key, height)
        }
        applyMeasuredBatch(updates)
      })
    }
    return rowObserverRef.current
  }, [applyMeasuredBatch])

  useEffect(() => () => {
    rowObserverRef.current?.disconnect()
    rowObserverRef.current = null
    rowElementsRef.current.clear()
    rowKeysByElementRef.current.clear()
  }, [])

  const bindRowElement = useCallback((key: string, element: HTMLElement | null) => {
    const previous = rowElementsRef.current.get(key)
    if (previous === element) return
    if (previous) {
      rowObserverRef.current?.unobserve(previous)
      rowKeysByElementRef.current.delete(previous)
      rowElementsRef.current.delete(key)
    }
    if (element) {
      rowElementsRef.current.set(key, element)
      rowKeysByElementRef.current.set(element, key)
      ensureRowObserver()?.observe(element)
    }
  }, [ensureRowObserver])

  useLayoutEffect(() => {
    const scrollEl = scrollController.getScrollElement()
    const currentViewportHeight = scrollEl?.clientHeight ?? viewportHeightPx

    if (!scrollController.isHeld()) {
      if (pendingBottomPinRef.current || scrollController.isFollowingBottom()) {
        pendingBottomPinRef.current = false
        scrollController.compensateDistanceFromBottom(0)
      } else if (scrollEl && anchorSnapshotRef.current !== null) {
        const snapshot = anchorSnapshotRef.current
        if (Math.abs(scrollEl.scrollTop - snapshot.scrollTop) <= 1) {
          const anchorEl = rowElementsRef.current.get(snapshot.key)
          if (anchorEl) {
            const viewTop = scrollEl.getBoundingClientRect().top
            const drift = rowVisibleRect(anchorEl).top - viewTop - snapshot.viewportTop
            if (Math.abs(drift) > HEIGHT_EPSILON_PX) {
              scrollController.adjustScrollTop(drift)
            }
          }
        }
      }
    } else {
      pendingBottomPinRef.current = false
    }

    const activeDist = scrollController.isFollowingBottom() ? 0 : scrollController.getDistanceFromBottom()
    if (layoutMeasurePassRef.current < 4) {
      layoutMeasurePassRef.current += 1
      syncWindow(activeDist, currentViewportHeight, layout)
      measureMountedRows()
    }
    refreshAnchorSnapshot(layout, { startIndex, endIndex })
  }, [
    endIndex,
    layout,
    measureMountedRows,
    refreshAnchorSnapshot,
    scrollController,
    startIndex,
    syncWindow,
    viewportHeightPx
  ])

  useEffect(() => () => {
    writeCachedHeights(cacheKey, widthBucketRef.current, measuredHeightsRef.current)
  }, [cacheKey])

  const scrollToTurn = useCallback((turnId: string, options?: ScrollToTurnOptions): Promise<HTMLElement | null> => {
    const entry = entries.find((candidate) => candidate.turnId === turnId)
    const scrollEl = scrollController.getScrollElement()
    if (!entry || !scrollEl) return Promise.resolve(null)

    const align = options?.align ?? 'start'
    const behavior = options?.behavior ?? 'instant'

    const existing = rowElementsRef.current.get(entry.key)
    if (existing) {
      scrollController.holdViewport()
      existing.scrollIntoView({ block: align, behavior })
      return Promise.resolve(existing)
    }

    scrollController.holdViewport()
    anchorSnapshotRef.current = null
    const currentLayout = layoutRef.current
    const currentViewportHeight = scrollEl.clientHeight || viewportHeightPx || 600
    const targetDist = distanceForTurnAlignment({
      layout: currentLayout,
      turnKey: entry.key,
      viewportHeightPx: currentViewportHeight,
      align
    })
    if (targetDist !== null) {
      const containerEl = containerRef.current
      const trailingBelowPx = containerEl
        ? Math.max(
            0,
            scrollEl.scrollHeight -
              (containerEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop) -
              currentLayout.totalHeightPx
          )
        : 0
      syncWindow(targetDist, currentViewportHeight, currentLayout)
      scrollController.compensateDistanceFromBottom(targetDist + trailingBelowPx)
    }

    const startedAt = performance.now()
    return new Promise((resolve) => {
      const waitForNode = (): void => {
        const node = rowElementsRef.current.get(entry.key)
        if (node) {
          node.scrollIntoView({ block: align, behavior: 'instant' })
          resolve(node)
          return
        }
        if (performance.now() - startedAt > REVEAL_TIMEOUT_MS) {
          resolve(null)
          return
        }
        requestAnimationFrame(waitForNode)
      }
      requestAnimationFrame(waitForNode)
    })
  }, [entries, scrollController, syncWindow, viewportHeightPx])

  useImperativeHandle(handleRef, () => ({ scrollToTurn }), [scrollToTurn])

  const topSpacerPx = virtualizing && startIndex > 0 ? (layout.topOffsetsPx[startIndex] ?? 0) : 0
  const hasBelow = virtualizing && endIndex < entries.length
  const lastRenderedIndex = endIndex - 1
  const renderedBottomPx = virtualizing && lastRenderedIndex >= startIndex
    ? (layout.topOffsetsPx[lastRenderedIndex] ?? 0) + (layout.heightsPx[lastRenderedIndex] ?? 0)
    : topSpacerPx
  const bottomSpacerPx = hasBelow ? Math.max(0, layout.totalHeightPx - renderedBottomPx) : 0

  const renderedEntries = entries.slice(startIndex, endIndex)

  return (
    <div ref={containerRef} className="dc-virtualized-turns">
      {topSpacerPx > 0 && (
        <div className="dc-virtualized-turns-spacer" style={{ height: topSpacerPx }} aria-hidden="true" />
      )}
      {renderedEntries.map((entry, offset) => {
        const index = startIndex + offset
        const marginTop = offset === 0 ? 0 : gapPx
        return (
          <VirtualizedTurnRow
            key={entry.key}
            rowKey={entry.key}
            marginTop={marginTop}
            bindElement={bindRowElement}
          >
            {renderEntry(entry, index)}
          </VirtualizedTurnRow>
        )
      })}
      {bottomSpacerPx > 0 && (
        <div className="dc-virtualized-turns-spacer" style={{ height: bottomSpacerPx }} aria-hidden="true" />
      )}
    </div>
  )
}

function VirtualizedTurnRow({
  rowKey,
  marginTop,
  bindElement,
  children
}: {
  rowKey: string
  marginTop: number
  bindElement: (key: string, element: HTMLElement | null) => void
  children: ReactNode
}): JSX.Element {
  const ref = useCallback((node: HTMLDivElement | null) => {
    bindElement(rowKey, node)
  }, [bindElement, rowKey])

  return (
    <div ref={ref} className="dc-virtualized-turn" style={marginTop > 0 ? { marginTop } : undefined}>
      {children}
    </div>
  )
}
