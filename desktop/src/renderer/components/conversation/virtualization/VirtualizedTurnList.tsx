import {
  useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type JSX, type ReactNode, type Ref
} from 'react'
import type { TranscriptScrollController } from '../../../hooks/useAutoScroll'
import {
  computeRenderedRangeWithHysteresis, distanceForTurnAlignment, sameTurnKeys,
  type TurnVirtualEntry, type TurnVirtualLayout, type TurnVirtualRange, type TurnVirtualWindowState
} from './turnVirtualLayout'
import {
  initialWindowRange, savedTurnWindow, saveTurnWindow, zoomOf
} from './turnViewport'
import { useTurnMeasurements } from './useTurnMeasurements'
import { useRetainedTurns } from './useRetainedTurns'

export interface ScrollToTurnOptions {
  align?: 'start' | 'center'
  response?: boolean
  signal?: AbortSignal
}

export interface VirtualizedTurnListHandle {
  scrollToTurn: (turnId: string, options?: ScrollToTurnOptions) => Promise<HTMLElement | null>
  getGapBounds: (id: number) => { top: number; bottom: number } | null
}

interface VirtualizedTurnListProps<TEntry extends TurnVirtualEntry> {
  cacheKey?: string
  entries: readonly TEntry[]
  scrollController: TranscriptScrollController
  renderEntry: (entry: TEntry, index: number) => ReactNode
  onWindowStart?: (entry: TEntry) => void
  handleRef?: Ref<VirtualizedTurnListHandle>
  editingKey?: string
  responseHosts?: ReadonlyMap<string, string>
}

interface Reveal {
  key: string
  options: ScrollToTurnOptions
  finish: (target: HTMLElement | null) => void
}

function rangeAt(layout: TurnVirtualLayout, distanceFromBottomPx: number, viewportHeightPx: number,
  previous: TurnVirtualWindowState | null = null): TurnVirtualRange {
  return computeRenderedRangeWithHysteresis({ layout, distanceFromBottomPx, viewportHeightPx, previous })
}

export function VirtualizedTurnList<TEntry extends TurnVirtualEntry>({
  cacheKey, entries, scrollController, renderEntry, handleRef, editingKey, responseHosts, onWindowStart
}: VirtualizedTurnListProps<TEntry>): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [saved] = useState(() => savedTurnWindow(cacheKey))
  const pending = useRef<Reveal | null>(null)
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const anchor = useRef<{ key: string; top: number; scrollTop: number } | null>(null)

  const { layout, metrics, rows, bind } = useTurnMeasurements(root, entries, saved, next => {
    const scroll = scrollController.getScrollElement()
    if (!scroll || pending.current || scrollController.isHeld()) return
    if (scrollController.isFollowingBottom()) scrollController.compensateDistanceFromBottom(0)
    updateWindow(scrollController.getDistanceFromBottom(), scroll.clientHeight, next)
  })
  const [state, setState] = useState<TurnVirtualWindowState>(() => {
    const viewportHeightPx = scrollController.getScrollElement()?.clientHeight || saved?.window.viewportHeightPx || 800
    const distanceFromBottomPx = saved?.window.distanceFromBottomPx ?? 0
    return {
      viewportHeightPx, distanceFromBottomPx, turnKeys: layout.turnKeys,
      renderedRange: initialWindowRange(saved, layout) ?? rangeAt(layout, distanceFromBottomPx, viewportHeightPx)
    }
  })
  const current = useRef(state)
  const committed = useRef(layout)

  let range = state.renderedRange
  if (reveal) {
    const target = distanceForTurnAlignment({ layout, turnKey: reveal.key, viewportHeightPx: state.viewportHeightPx, align: 'center' })
    if (target !== null) range = rangeAt(layout, target, state.viewportHeightPx)
  } else if (!sameTurnKeys(state.turnKeys, layout.turnKeys)) {
    const key = anchor.current?.key ?? state.turnKeys[range.startIndex]
    const index = layout.turnIndexByKey.get(key)
    if (index !== undefined && !scrollController.isFollowingBottom()) {
      const startIndex = Math.max(0, index - (state.turnKeys.indexOf(key) - range.startIndex))
      range = {
        startIndex: Math.min(startIndex, index),
        endIndex: Math.min(entries.length, startIndex + range.endIndex - range.startIndex)
      }
    } else {
      range = rangeAt(layout, scrollController.isFollowingBottom() ? 0 : current.current.distanceFromBottomPx, state.viewportHeightPx)
    }
  }
  const { startIndex, endIndex } = range
  const indices = useRetainedTurns(root, layout, range, editingKey)
  const firstMounted = entries[indices[0]]
  useEffect(() => {
    if (firstMounted && !pending.current) onWindowStart?.(firstMounted)
  }, [firstMounted, onWindowStart])

  function captureAnchor(scroll: HTMLElement, snapshot: TurnVirtualLayout, range: TurnVirtualRange, start: number): void {
    const end = start + scroll.clientHeight
    const focus = scroll.ownerDocument.activeElement
    anchor.current = null
    for (let i = range.startIndex; i < range.endIndex; i++) {
      const top = snapshot.topOffsetsPx[i]
      if (top >= end) break
      if (top + snapshot.heightsPx[i] <= start) continue
      const key = snapshot.turnKeys[i]
      const node = rows.get(key)
      if (!node?.hasAttribute('data-reading-key') || metrics.heights[key] !== snapshot.heightsPx[i]) continue
      const focused = node.contains(focus)
      if (!anchor.current || focused) anchor.current = { key, top, scrollTop: scroll.scrollTop }
      if (focused) break
    }
  }

  function updateWindow(distance: number, height: number, next: TurnVirtualLayout): void {
    if (height <= 0 || pending.current) return
    const scroll = scrollController.getScrollElement()
    const list = root.current
    if (!scroll || !list) return
    const following = scrollController.isFollowingBottom() && !scrollController.isHeld()
    const rect = following ? null : list.getBoundingClientRect()
    const start = rect?.height
      ? (scroll.getBoundingClientRect().top - rect.top) / zoomOf(scroll)
      : next.totalHeightPx - distance - height
    const distanceFromBottomPx = following ? 0 : Math.max(0, next.totalHeightPx - start - height)
    const previous = current.current
    const nextRange = rangeAt(next, distanceFromBottomPx, height, previous)
    if (following) anchor.current = null
    else captureAnchor(scroll, next, nextRange, start)
    current.current = { turnKeys: next.turnKeys, renderedRange: nextRange, distanceFromBottomPx, viewportHeightPx: height }
    if (nextRange.startIndex !== previous.renderedRange.startIndex || nextRange.endIndex !== previous.renderedRange.endIndex ||
      previous.viewportHeightPx !== height || !sameTurnKeys(previous.turnKeys, next.turnKeys)) {
      setState(current.current)
    }
  }

  const onMetrics = useEffectEvent((distance: number, height: number) => {
    updateWindow(distance, height, committed.current)
  })
  useLayoutEffect(() => {
    const list = root.current!
    const release = (): void => { list.style.minHeight = '' }
    const reserve = (event: Event): void => {
      const scroll = scrollController.getScrollElement()
      if (!scroll || scrollController.isFollowingBottom() || !scroll.scrollTop || !(event.target instanceof Element)) return
      if (event.target.getBoundingClientRect().top < scroll.getBoundingClientRect().top) return
      const minimum = committed.current.totalHeightPx - scrollController.getDistanceFromBottom()
      list.style.minHeight = minimum > 0 ? `${minimum}px` : ''
    }
    list.addEventListener('dc-turn-collapse', reserve)
    const scroll = list.closest('[role="log"]')
    scroll?.addEventListener('dc-turn-reveal', release)
    const unsubscribe = scrollController.subscribeScroll((distance, height) => {
      if (list.style.minHeight && scrollController.isFollowingBottom()) release()
      onMetrics(distance, height)
    })
    const cancel = scrollController.subscribeUserScroll(() => {
      release()
      pending.current?.finish(null)
    })
    return () => {
      list.removeEventListener('dc-turn-collapse', reserve)
      scroll?.removeEventListener('dc-turn-reveal', release)
      unsubscribe()
      cancel()
      pending.current?.finish(null)
    }
  }, [scrollController])

  useLayoutEffect(() => {
    const previousLayout = committed.current
    committed.current = layout
    const scroll = scrollController.getScrollElement()
    if (!scroll || pending.current) return
    if (!scrollController.isHeld()) {
      if (scrollController.isFollowingBottom()) {
        scrollController.compensateDistanceFromBottom(0)
      } else if (previousLayout !== layout && anchor.current) {
        const { key, top, scrollTop } = anchor.current
        const index = layout.turnIndexByKey.get(key)
        if (index !== undefined && Math.abs(scroll.scrollTop - scrollTop) <= 1) {
          scrollController.adjustScrollTop(layout.topOffsetsPx[index] - top)
        }
      }
    }
    updateWindow(scrollController.getDistanceFromBottom(), scroll.clientHeight, layout)
  }, [layout, scrollController, startIndex, endIndex, reveal])

  useLayoutEffect(() => () => {
    if (!cacheKey) return
    const heights: Record<string, number> = {}
    for (const key of committed.current.turnKeys) {
      if (metrics.heights[key] !== undefined) heights[key] = metrics.heights[key]
    }
    saveTurnWindow(cacheKey, { ...metrics, heights, window: current.current })
  }, [cacheKey, metrics])

  const byId = useMemo(() => new Map(entries.filter(entry => entry.gapId === undefined)
    .map(entry => [entry.turnId, entry.key])), [entries])

  useImperativeHandle(handleRef, () => ({
    getGapBounds(id) {
      const index = layout.turnIndexByKey.get(`gap:${id}`)
      const list = root.current
      const scroll = scrollController.getScrollElement()
      if (index === undefined || !list || !scroll) return null
      const box = list.getBoundingClientRect()
      const zoom = zoomOf(list)
      const top = (box.height ? box.top : scroll.getBoundingClientRect().top - scroll.scrollTop) +
        layout.topOffsetsPx[index] * zoom
      return { top, bottom: top + layout.heightsPx[index] * zoom }
    },
    scrollToTurn(turnId, options = {}) {
      const host = responseHosts?.get(turnId)
      const key = byId.get(host && (options.response || !byId.has(turnId)) ? host : turnId)
      if (!key || options.signal?.aborted || !scrollController.getScrollElement()) return Promise.resolve(null)
      pending.current?.finish(null)
      scrollController.holdViewport()
      anchor.current = null
      return new Promise<HTMLElement | null>(resolve => {
        const abort = (): void => request.finish(null)
        const request: Reveal = {
          key, options,
          finish(target) {
            options.signal?.removeEventListener('abort', abort)
            if (pending.current === request) {
              pending.current = null
              setReveal(null)
            }
            resolve(target)
          }
        }
        options.signal?.addEventListener('abort', abort, { once: true })
        pending.current = request
        setReveal(request)
      })
    }
  }), [byId, layout, responseHosts, scrollController])

  useLayoutEffect(() => {
    if (!reveal || pending.current !== reveal) return
    const node = rows.get(reveal.key)
    if (!node) {
      reveal.finish(null)
      return
    }
    const { align = 'start' } = reveal.options
    const scroll = scrollController.getScrollElement()!
    const list = root.current!
    const distance = distanceForTurnAlignment({
      layout, turnKey: reveal.key, viewportHeightPx: scroll.clientHeight, align
    })
    if (distance !== null) {
      const rect = list.getBoundingClientRect()
      const start = rect.height > 0
        ? scroll.scrollTop + (rect.top - scroll.getBoundingClientRect().top) / zoomOf(scroll) : 0
      const trailing = Math.max(0, scroll.scrollHeight - start - layout.totalHeightPx)
      scrollController.compensateDistanceFromBottom(distance + trailing)
    }
    node.scrollIntoView({ block: align, behavior: 'instant' })
    reveal.finish(node)
    updateWindow(scrollController.getDistanceFromBottom(), scroll.clientHeight, layout)
  }, [reveal, layout, rows, scrollController])

  const top = layout.topOffsetsPx[startIndex] ?? 0
  const bottom = endIndex < entries.length && endIndex > startIndex
    ? layout.totalHeightPx - layout.topOffsetsPx[endIndex - 1] - layout.heightsPx[endIndex - 1]
    : 0

  return (
    <div ref={root} className="dc-virtualized-turns" style={{ height: layout.totalHeightPx }}>
      {top > 0 && <div className="dc-virtualized-turns-spacer" style={{ height: top }} aria-hidden="true" />}
      {indices.map(index => {
        const entry = entries[index]
        const outside = index < startIndex || index >= endIndex
        return (
          <TurnRow
            key={entry.key}
            entry={entry}
            height={layout.heightsPx[index]}
            top={outside ? layout.topOffsetsPx[index] : undefined}
            gap={index === startIndex ? 0 : entry.gapBeforePx ?? metrics.gap}
            bind={bind}
          >
            {renderEntry(entry, index)}
          </TurnRow>
        )
      })}
      {bottom > 0 && <div className="dc-virtualized-turns-spacer" style={{ height: bottom }} aria-hidden="true" />}
    </div>
  )
}

function TurnRow({ entry, height, top, gap, bind, children }: {
  entry: TurnVirtualEntry
  height: number
  top?: number
  gap: number
  bind: (key: string, node: HTMLDivElement | null) => void
  children: ReactNode
}): JSX.Element {
  const ref = useCallback((node: HTMLDivElement | null) => bind(entry.key, node), [entry.key, bind])
  return (
    <div
      className="dc-virtualized-turn"
      data-row-key={entry.key}
      data-retained={top !== undefined ? '' : undefined}
      style={top !== undefined ? { top, height } : { marginTop: gap, height }}
    >
      <div ref={ref} data-reading-key={entry.gapId === undefined ? entry.key : undefined}>
        {children}
      </div>
    </div>
  )
}
