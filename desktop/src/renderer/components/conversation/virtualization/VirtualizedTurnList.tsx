import {
  useCallback, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type JSX, type ReactNode, type Ref
} from 'react'
import type { TranscriptScrollController } from '../../../hooks/useAutoScroll'
import {
  computeRenderedRangeWithHysteresis, distanceForTurnAlignment, sameTurnKeys,
  type TurnVirtualEntry, type TurnVirtualLayout, type TurnVirtualRange, type TurnVirtualWindowState
} from './turnVirtualLayout'
import {
  initialWindowRange, rowRect, savedTurnWindow, saveTurnWindow, zoomOf, type ReadingAnchor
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

function visibleAnchor(
  el: HTMLElement, rows: Map<string, HTMLElement>, layout: TurnVirtualLayout, range: TurnVirtualRange
): ReadingAnchor | null {
  const view = el.getBoundingClientRect()
  let first: ReadingAnchor | null = null
  const focus = el.ownerDocument.activeElement
  for (let i = range.startIndex; i < range.endIndex; i++) {
    const key = layout.turnKeys[i]
    const node = rows.get(key)
    if (!node?.hasAttribute('data-reading-key')) continue
    const box = rowRect(node)
    if (box.height <= 0 || box.bottom <= view.top || box.top >= view.bottom) continue
    const anchor = { key, offset: (box.top - view.top) / zoomOf(el), scrollTop: el.scrollTop }
    if (focus && node.contains(focus)) return anchor
    first ??= anchor
  }
  return first
}

export function VirtualizedTurnList<TEntry extends TurnVirtualEntry>({
  cacheKey, entries, scrollController, renderEntry, handleRef, editingKey, responseHosts
}: VirtualizedTurnListProps<TEntry>): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [saved] = useState(() => savedTurnWindow(cacheKey))
  const pending = useRef<Reveal | null>(null)
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const anchor = useRef<ReadingAnchor | null>(null)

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

  function updateWindow(distance: number, height: number, next: TurnVirtualLayout): void {
    if (height <= 0 || pending.current) return
    const scroll = scrollController.getScrollElement()
    const list = root.current
    if (!scroll || !list) return
    let distanceFromBottomPx = distance
    if (scrollController.isFollowingBottom() && !scrollController.isHeld()) {
      distanceFromBottomPx = 0
    } else {
      const rect = list.getBoundingClientRect()
      if (rect.height > 0) {
        // Until the next measurement a streaming row and its spacer can have different heights.
        const listTop = (rect.top - scroll.getBoundingClientRect().top) / zoomOf(scroll)
        distanceFromBottomPx = Math.max(0, listTop + next.totalHeightPx - height)
      }
    }
    const previous = current.current
    const nextRange = rangeAt(next, distanceFromBottomPx, height, previous)
    current.current = { turnKeys: next.turnKeys, renderedRange: nextRange, distanceFromBottomPx, viewportHeightPx: height }
    if (nextRange.startIndex !== previous.renderedRange.startIndex || nextRange.endIndex !== previous.renderedRange.endIndex ||
      previous.viewportHeightPx !== height || !sameTurnKeys(previous.turnKeys, next.turnKeys)) {
      setState(current.current)
    }
  }

  const onMetrics = useEffectEvent((distance: number, height: number) => {
    const scroll = scrollController.getScrollElement()
    if (!scroll || pending.current) return
    // A container resize can arrive before the row observer. Keep the pre-resize bookmark.
    if (!anchor.current || anchor.current.scrollTop !== scroll.scrollTop) {
      anchor.current = visibleAnchor(scroll, rows, committed.current, current.current.renderedRange)
    }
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
    committed.current = layout
    const scroll = scrollController.getScrollElement()
    if (!scroll || pending.current) return
    if (!scrollController.isHeld()) {
      if (scrollController.isFollowingBottom()) {
        scrollController.compensateDistanceFromBottom(0)
      } else {
        const previous = anchor.current
        const row = previous && rows.get(previous.key)
        if (row && Math.abs(scroll.scrollTop - previous.scrollTop) <= 1) {
          const offset = (rowRect(row).top - scroll.getBoundingClientRect().top) / zoomOf(scroll)
          scrollController.adjustScrollTop(offset - previous.offset)
        }
      }
    }
    updateWindow(scrollController.getDistanceFromBottom(), scroll.clientHeight, layout)
    anchor.current = visibleAnchor(scroll, rows, layout, { startIndex, endIndex })
  }, [layout, scrollController, startIndex, endIndex, rows, reveal])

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
    anchor.current = visibleAnchor(scroll, rows, layout, { startIndex, endIndex })
  }, [reveal, layout, rows, scrollController, startIndex, endIndex])

  const top = layout.topOffsetsPx[startIndex] ?? 0
  const bottom = endIndex < entries.length && endIndex > startIndex
    ? layout.totalHeightPx - layout.topOffsetsPx[endIndex - 1] - layout.heightsPx[endIndex - 1]
    : 0

  return (
    <div ref={root} className="dc-virtualized-turns">
      {top > 0 && <div className="dc-virtualized-turns-spacer" style={{ height: top }} aria-hidden="true" />}
      {indices.map(index => {
        const entry = entries[index]
        const outside = index < startIndex || index >= endIndex
        return (
          <TurnRow
            key={entry.key}
            entry={entry}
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

function TurnRow({ entry, top, gap, bind, children }: {
  entry: TurnVirtualEntry
  top?: number
  gap: number
  bind: (key: string, node: HTMLDivElement | null) => void
  children: ReactNode
}): JSX.Element {
  const ref = useCallback((node: HTMLDivElement | null) => bind(entry.key, node), [entry.key, bind])
  return (
    <div
      ref={ref}
      className="dc-virtualized-turn"
      data-row-key={entry.key}
      data-reading-key={entry.gapId === undefined ? entry.key : undefined}
      data-retained={top !== undefined ? '' : undefined}
      style={top !== undefined ? { top } : { marginTop: gap }}
    >
      {children}
    </div>
  )
}
