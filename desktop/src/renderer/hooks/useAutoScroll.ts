import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { prefersReducedMotion } from '../utils/appearance'
import { trackTranscriptScrollInput } from './transcriptScrollInput'

const RESUME_DISTANCE = 24
const BUTTON_DISTANCE = 112
const JUMP_DURATION_MS = 260
const SETTLE_FRAME_COUNT = 3
const holds = new WeakMap<HTMLElement, Set<() => void>>()
const viewports = new WeakMap<HTMLElement, {
  suspend: () => void
  release: () => void
}>()
const programmaticWrites = new WeakMap<HTMLElement, number>()

export function isProgrammaticScrollPosition(element: HTMLElement): boolean {
  return programmaticWrites.get(element) === element.scrollTop
}

export function writeTranscriptScrollTop(element: HTMLElement, top: number): void {
  const target = Math.max(0, Math.min(element.scrollHeight - element.clientHeight, top))
  if (Math.abs(element.scrollTop - target) <= 0.5) return
  element.scrollTop = target
  programmaticWrites.set(element, element.scrollTop)
}

export function holdFollowBottom(element: HTMLElement, interrupt?: () => void): () => void {
  const active = holds.get(element) ?? new Set<() => void>()
  const release = (): void => {
    if (!active.delete(stop) || active.size) return
    holds.delete(element)
    viewports.get(element)?.release()
  }
  const stop = (): void => {
    interrupt?.()
    release()
  }
  active.add(stop)
  holds.set(element, active)
  viewports.get(element)?.suspend()
  return release
}

export function distanceFromBottomPx(element: HTMLElement): number {
  return Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop)
}

export interface TranscriptScrollPosition {
  scrollTop: number
  followBottom: boolean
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
  subscribeUserScroll: (listener: () => void) => () => void
}

interface UseAutoScrollResult {
  scrollRef: RefObject<HTMLDivElement | null>
  showScrollButton: boolean
  scrollToBottom: () => void
  jumpToBottom: () => void
  restorePosition: (position: TranscriptScrollPosition) => void
  scrollController: TranscriptScrollController
}

function createAutoScroll(scrollRef: RefObject<HTMLDivElement | null>, showButton: (show: boolean) => void) {
  const listeners = new Set<ScrollMetricsListener>()
  const userListeners = new Set<() => void>()
  let input: ReturnType<typeof trackTranscriptScrollInput> | undefined
  let following = true
  let jumping = false
  let frame: number | null = null
  let lastTop = 0
  let lastMax = 0

  function measure(el: HTMLElement): number {
    lastTop = el.scrollTop
    lastMax = el.scrollHeight - el.clientHeight
    const distance = Math.max(0, lastMax - lastTop)
    showButton(distance > BUTTON_DISTANCE)
    return distance
  }

  function publish(el: HTMLElement): void {
    const distance = measure(el)
    for (const listener of listeners) listener(distance, el.clientHeight)
  }

  function cancelMotion(): void {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    jumping = false
  }

  function holdViewport(): void {
    cancelMotion()
    input?.reset()
    const el = scrollRef.current
    if (el) holds.get(el)?.forEach(stop => stop())
    following = false
  }

  function pin(el: HTMLElement): void {
    writeTranscriptScrollTop(el, el.scrollHeight - el.clientHeight)
    publish(el)
  }

  function scrollToBottom(): void {
    const el = scrollRef.current
    if (!el) return
    holdViewport()
    following = true
    pin(el)
    let remaining = SETTLE_FRAME_COUNT
    const settle = (): void => {
      frame = null
      if (scrollRef.current !== el || !following || holds.has(el)) return
      if (distanceFromBottomPx(el) > 1) pin(el)
      if (--remaining > 0) frame = requestAnimationFrame(settle)
    }
    frame = requestAnimationFrame(settle)
  }

  function jumpToBottom(): void {
    const el = scrollRef.current
    if (!el) return
    const distance = distanceFromBottomPx(el)
    const farJump = distance > 2 * el.clientHeight && el.querySelector('.dc-virtualized-turns-spacer:last-child')
    if (prefersReducedMotion() || distance <= RESUME_DISTANCE || farJump) {
      scrollToBottom()
      return
    }

    holdViewport()
    jumping = true
    const start = performance.now()
    const step = (now: number): void => {
      if (!jumping || scrollRef.current !== el) return
      const progress = Math.min(1, Math.max(0, now - start) / JUMP_DURATION_MS)
      const remaining = distance * (1 - progress) ** 3
      writeTranscriptScrollTop(el, el.scrollHeight - el.clientHeight - remaining)
      if (distanceFromBottomPx(el) <= RESUME_DISTANCE) {
        scrollToBottom()
        return
      }
      publish(el)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  function restorePosition(position: TranscriptScrollPosition): void {
    if (position.followBottom) return scrollToBottom()
    const el = scrollRef.current
    if (!el) return
    holdViewport()
    writeTranscriptScrollTop(el, position.scrollTop)
    publish(el)
  }

  function attach(el: HTMLElement) {
    measure(el)
    viewports.set(el, {
      suspend: cancelMotion,
      release: () => {
        following = following && distanceFromBottomPx(el) < 3
        publish(el)
      }
    })

    input = trackTranscriptScrollInput(el, {
      onDragStart() {
        cancelMotion()
        measure(el)
      },
      jumpToBottom,
      onIntent(direction) {
        cancelMotion()
        if (direction === 'up') {
          if (el.scrollHeight > el.clientHeight) following = false
        } else if (distanceFromBottomPx(el) <= RESUME_DISTANCE) {
          following = true
        }
        for (const listener of userListeners) listener()
      }
    })

    function onScroll(): void {
      const delta = el.scrollTop - lastTop
      const sameRange = lastMax === el.scrollHeight - el.clientHeight
      if (!isProgrammaticScrollPosition(el)) {
        programmaticWrites.delete(el)
        if (sameRange && !holds.has(el)) {
          const direction = input?.movement(delta)
          if (direction === 'down' && distanceFromBottomPx(el) <= RESUME_DISTANCE) following = true
          if (!direction && delta < 0) following = false
        }
      }
      if (following && !holds.has(el) && delta === 0 && !sameRange) pin(el)
      else publish(el)
    }

    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelMotion()
      input?.dispose()
      el.removeEventListener('scroll', onScroll)
      viewports.delete(el)
      holds.get(el)?.forEach(stop => stop())
      programmaticWrites.delete(el)
    }
  }

  const scrollController: TranscriptScrollController = {
    getScrollElement: () => scrollRef.current,
    getDistanceFromBottom: () => scrollRef.current ? distanceFromBottomPx(scrollRef.current) : 0,
    isFollowingBottom: () => following || jumping,
    isHeld: () => jumping || (scrollRef.current !== null && holds.has(scrollRef.current)),
    compensateDistanceFromBottom(distance) {
      const el = scrollRef.current
      if (!el) return
      writeTranscriptScrollTop(el, el.scrollHeight - el.clientHeight - Math.max(0, distance))
      measure(el)
    },
    adjustScrollTop(delta) {
      const el = scrollRef.current
      if (!el) return
      writeTranscriptScrollTop(el, el.scrollTop + delta)
      measure(el)
    },
    holdViewport,
    subscribeScroll(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeUserScroll(listener) {
      userListeners.add(listener)
      return () => { userListeners.delete(listener) }
    }
  }

  return {
    attach, scrollController, scrollToBottom, jumpToBottom, restorePosition,
    follow() {
      if (following && !scrollController.isHeld()) scrollToBottom()
      else if (scrollRef.current) measure(scrollRef.current)
    },
    resize(el: HTMLElement) {
      if (following && !holds.has(el)) pin(el)
      else publish(el)
    }
  }
}

export function useAutoScroll(contentLength: number, contentReady = true): UseAutoScrollResult {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [showScrollButton, setShowScrollButton] = useState(false)
  const auto = useMemo(() => createAutoScroll(scrollRef, setShowScrollButton), [])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el) return auto.attach(el)
  }, [auto, contentReady])

  useLayoutEffect(() => {
    if (contentReady) auto.follow()
  }, [auto, contentLength, contentReady])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!contentReady || !el) return
    const observer = new ResizeObserver(() => auto.resize(el))
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [auto, contentReady])

  return {
    scrollRef, showScrollButton,
    scrollToBottom: auto.scrollToBottom,
    jumpToBottom: auto.jumpToBottom,
    restorePosition: auto.restorePosition,
    scrollController: auto.scrollController
  }
}
