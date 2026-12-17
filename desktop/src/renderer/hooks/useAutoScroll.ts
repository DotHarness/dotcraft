import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

const AT_BOTTOM_THRESHOLD = 20
const SETTLE_FRAME_COUNT = 3
const holds = new WeakMap<HTMLElement, number>()
const remeasures = new WeakMap<HTMLElement, () => void>()
const programmaticWrites = new WeakMap<HTMLElement, number>()

export function isProgrammaticScrollPosition(element: HTMLElement): boolean {
  const written = programmaticWrites.get(element)
  return written !== undefined && Math.abs(element.scrollTop - written) <= 1
}

export function holdFollowBottom(element: HTMLElement): () => void {
  holds.set(element, (holds.get(element) ?? 0) + 1)
  return () => {
    const count = (holds.get(element) ?? 1) - 1
    if (count > 0) {
      holds.set(element, count)
      return
    }
    holds.delete(element)
    remeasures.get(element)?.()
  }
}

export function distanceFromBottomPx(element: HTMLElement): number {
  return Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop)
}

export interface TranscriptScrollPosition {
  scrollTop: number
  followBottom: boolean
  distanceFromBottom?: number
}

export function readTranscriptScrollPosition(element: HTMLElement): TranscriptScrollPosition {
  const distanceFromBottom = distanceFromBottomPx(element)
  return {
    scrollTop: element.scrollTop,
    followBottom: distanceFromBottom <= AT_BOTTOM_THRESHOLD,
    distanceFromBottom
  }
}

export type ScrollMetricsListener = (distanceFromBottomPx: number, viewportHeightPx: number) => void

export interface TranscriptScrollController {
  getScrollElement: () => HTMLDivElement | null
  getDistanceFromBottom: () => number
  isFollowingBottom: () => boolean
  isHeld: () => boolean
  compensateDistanceFromBottom: (nextDistanceFromBottomPx: number) => void
  adjustScrollTop: (deltaPx: number) => void
  holdViewport: () => void
  subscribeScroll: (listener: ScrollMetricsListener) => () => void
}

interface UseAutoScrollResult {
  scrollRef: React.RefObject<HTMLDivElement | null>
  showScrollButton: boolean
  scrollToBottom: () => void
  restorePosition: (position: TranscriptScrollPosition) => void
  scrollController: TranscriptScrollController
}

export function useAutoScroll(contentLength: number, contentReady = true): UseAutoScrollResult {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const isAtBottomRef = useRef(true)
  const programmaticScrollTopRef = useRef<number | null>(null)
  const lastScrollTopRef = useRef(0)
  const settleFrameRef = useRef<number | null>(null)
  const scrollListenersRef = useRef(new Set<ScrollMetricsListener>())
  const [isAtBottom, setIsAtBottom] = useState(true)

  const cancelSettle = useCallback(() => {
    if (settleFrameRef.current !== null) {
      cancelAnimationFrame(settleFrameRef.current)
      settleFrameRef.current = null
    }
  }, [])

  const notifyScrollListeners = useCallback((distance: number, viewportHeight: number) => {
    for (const listener of scrollListenersRef.current) {
      listener(distance, viewportHeight)
    }
  }, [])

  const updateAtBottom = useCallback((next: boolean) => {
    isAtBottomRef.current = next
    setIsAtBottom(next)
  }, [])

  const writeScrollTop = useCallback((el: HTMLElement, targetTop: number): boolean => {
    const clamped = Math.max(0, targetTop)
    if (Math.abs(el.scrollTop - clamped) <= 0.5) {
      lastScrollTopRef.current = el.scrollTop
      return false
    }
    el.scrollTop = clamped
    programmaticScrollTopRef.current = el.scrollTop
    programmaticWrites.set(el, el.scrollTop)
    lastScrollTopRef.current = el.scrollTop
    return true
  }, [])

  const pinToBottomNow = useCallback((el: HTMLElement): void => {
    const nextScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    writeScrollTop(el, nextScrollTop)
    notifyScrollListeners(distanceFromBottomPx(el), el.clientHeight)
  }, [notifyScrollListeners, writeScrollTop])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    cancelSettle()
    updateAtBottom(true)
    pinToBottomNow(el)

    let remaining = SETTLE_FRAME_COUNT
    const settle = (): void => {
      settleFrameRef.current = null
      const current = scrollRef.current
      if (!current || !isAtBottomRef.current || holds.has(current)) return
      if (distanceFromBottomPx(current) > 1) pinToBottomNow(current)
      remaining -= 1
      if (remaining > 0) settleFrameRef.current = requestAnimationFrame(settle)
    }
    settleFrameRef.current = requestAnimationFrame(settle)
  }, [cancelSettle, pinToBottomNow, updateAtBottom])

  const compensateDistanceFromBottom = useCallback((nextDistanceFromBottomPx: number) => {
    const el = scrollRef.current
    if (!el) return
    const targetTop = Math.max(0, el.scrollHeight - el.clientHeight - Math.max(0, nextDistanceFromBottomPx))
    writeScrollTop(el, targetTop)
    if (distanceFromBottomPx(el) <= AT_BOTTOM_THRESHOLD && !isAtBottomRef.current) {
      updateAtBottom(true)
    }
  }, [updateAtBottom, writeScrollTop])

  const adjustScrollTop = useCallback((deltaPx: number) => {
    const el = scrollRef.current
    if (!el || Math.abs(deltaPx) <= 0.5) return
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
    writeScrollTop(el, Math.min(maxTop, Math.max(0, el.scrollTop + deltaPx)))
    if (distanceFromBottomPx(el) <= AT_BOTTOM_THRESHOLD && !isAtBottomRef.current) {
      updateAtBottom(true)
    }
  }, [updateAtBottom, writeScrollTop])

  const holdViewport = useCallback(() => {
    cancelSettle()
    updateAtBottom(false)
  }, [cancelSettle, updateAtBottom])

  const restorePosition = useCallback((position: TranscriptScrollPosition) => {
    if (position.followBottom) {
      scrollToBottom()
      return
    }
    const el = scrollRef.current
    if (!el) return
    cancelSettle()
    const targetTop = position.distanceFromBottom !== undefined
      ? Math.max(0, el.scrollHeight - el.clientHeight - position.distanceFromBottom)
      : position.scrollTop
    writeScrollTop(el, targetTop)
    updateAtBottom(false)
    notifyScrollListeners(distanceFromBottomPx(el), el.clientHeight)
  }, [cancelSettle, notifyScrollListeners, scrollToBottom, updateAtBottom, writeScrollTop])

  useEffect(() => () => cancelSettle(), [cancelSettle])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    lastScrollTopRef.current = el.scrollTop

    const handleWheel = (event: WheelEvent): void => {
      if (!event.defaultPrevented && !event.ctrlKey && event.deltaY < 0) {
        cancelSettle()
      }
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (event.target === el) {
        programmaticScrollTopRef.current = null
        cancelSettle()
      }
    }

    const handleScroll = (): void => {
      const currentTop = el.scrollTop
      const prevTop = lastScrollTopRef.current
      lastScrollTopRef.current = currentTop
      const dist = distanceFromBottomPx(el)
      const programmaticTop = programmaticScrollTopRef.current
      programmaticScrollTopRef.current = null
      const lastWritten = programmaticWrites.get(el)
      if (lastWritten !== undefined && Math.abs(currentTop - lastWritten) > 1) {
        programmaticWrites.delete(el)
      }

      notifyScrollListeners(dist, el.clientHeight)

      // Ignore delayed echoes from our own programmatic scroll writes even if content grew meanwhile.
      if (programmaticTop !== null && Math.abs(currentTop - programmaticTop) <= 1) return
      if (holds.has(el)) return

      if (dist <= AT_BOTTOM_THRESHOLD) {
        updateAtBottom(true)
        return
      }

      if (isAtBottomRef.current) {
        if (Math.abs(currentTop - prevTop) > 1) {
          cancelSettle()
          updateAtBottom(false)
        } else {
          pinToBottomNow(el)
        }
        return
      }

      updateAtBottom(false)
    }

    el.addEventListener('wheel', handleWheel, { passive: true })
    el.addEventListener('pointerdown', handlePointerDown, { passive: true })
    el.addEventListener('scroll', handleScroll, { passive: true })
    remeasures.set(el, () => {
      const next = readTranscriptScrollPosition(el)
      updateAtBottom(next.followBottom)
      notifyScrollListeners(next.distanceFromBottom ?? 0, el.clientHeight)
    })

    return () => {
      el.removeEventListener('wheel', handleWheel)
      el.removeEventListener('pointerdown', handlePointerDown)
      el.removeEventListener('scroll', handleScroll)
      remeasures.delete(el)
    }
  }, [cancelSettle, notifyScrollListeners, pinToBottomNow, updateAtBottom])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (contentReady && isAtBottomRef.current && !(el && holds.has(el))) {
      scrollToBottom()
    }
  }, [contentLength, contentReady, scrollToBottom])

  useEffect(() => {
    const el = scrollRef.current
    if (!contentReady || !el || typeof ResizeObserver === 'undefined') return

    const contentTarget = el.firstElementChild
    const observer = new ResizeObserver(() => {
      const dist = distanceFromBottomPx(el)
      notifyScrollListeners(dist, el.clientHeight)
      if (holds.has(el)) return
      if (isAtBottomRef.current) {
        pinToBottomNow(el)
      } else if (dist <= AT_BOTTOM_THRESHOLD) {
        updateAtBottom(true)
      }
    })
    observer.observe(el)
    if (contentTarget && contentTarget !== el) observer.observe(contentTarget)
    return () => observer.disconnect()
  }, [contentReady, notifyScrollListeners, pinToBottomNow, updateAtBottom])

  const scrollController = useMemo<TranscriptScrollController>(() => ({
    getScrollElement: () => scrollRef.current,
    getDistanceFromBottom: () => {
      const el = scrollRef.current
      return el ? distanceFromBottomPx(el) : 0
    },
    isFollowingBottom: () => isAtBottomRef.current,
    isHeld: () => scrollRef.current !== null && holds.has(scrollRef.current),
    compensateDistanceFromBottom,
    adjustScrollTop,
    holdViewport,
    subscribeScroll: (listener: ScrollMetricsListener) => {
      scrollListenersRef.current.add(listener)
      return () => { scrollListenersRef.current.delete(listener) }
    }
  }), [adjustScrollTop, compensateDistanceFromBottom, holdViewport])

  return {
    scrollRef,
    showScrollButton: !isAtBottom,
    scrollToBottom,
    restorePosition,
    scrollController
  }
}
