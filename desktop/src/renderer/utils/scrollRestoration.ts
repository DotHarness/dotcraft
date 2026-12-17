import { useCallback, useEffect, useRef } from 'react'

const savedScrollTops = new Map<string, number>()

const USER_SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '])

interface ScrollRestorationHandle {
  dispose: () => void
}

function listenForUserScroll(element: HTMLElement, onUserScroll: () => void, signal: AbortSignal): void {
  const options: AddEventListenerOptions = { passive: true, signal }
  element.addEventListener('wheel', onUserScroll, options)
  element.addEventListener('touchmove', onUserScroll, options)
  element.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target === element) onUserScroll()
    },
    options
  )
  element.addEventListener(
    'keydown',
    (event) => {
      if (!event.defaultPrevented && USER_SCROLL_KEYS.has(event.key)) onUserScroll()
    },
    options
  )
}

export function attachScrollRestoration(
  element: HTMLElement,
  targetTop: number,
  onScrollChange: (scrollTop: number) => void
): ScrollRestorationHandle {
  let stopObserving: (() => void) | undefined
  const desired = Math.max(0, targetTop)
  element.scrollTop = desired
  let lastAppliedTop: number | null = desired > 0 ? element.scrollTop : null

  const isPendingRestoredPosition = (currentTop: number): boolean => {
    if (lastAppliedTop === null) return false
    if (stopObserving !== undefined) return true
    if (currentTop === lastAppliedTop) return true
    lastAppliedTop = null
    return false
  }

  const handleScroll = (): void => {
    const currentTop = element.scrollTop
    if (!isPendingRestoredPosition(currentTop)) {
      onScrollChange(currentTop)
    }
  }

  const cancelRestoration = (): void => {
    lastAppliedTop = null
    stopObserving?.()
    onScrollChange(element.scrollTop)
  }

  if (desired - (lastAppliedTop ?? 0) >= 1 && typeof ResizeObserver !== 'undefined') {
    const reapply = (): void => {
      element.scrollTop = desired
      lastAppliedTop = element.scrollTop
      if (desired - lastAppliedTop < 1) {
        stopObserving?.()
      }
    }
    const observer = new ResizeObserver(reapply)
    const mutations = new MutationObserver(() => {
      for (const child of Array.from(element.children)) observer.observe(child)
      reapply()
    })
    const controller = new AbortController()
    listenForUserScroll(element, cancelRestoration, controller.signal)
    element.addEventListener(
      'focusin',
      (event) => {
        if (event.target instanceof Element && event.target.matches(':focus-visible')) {
          cancelRestoration()
        }
      },
      { passive: true, signal: controller.signal }
    )
    stopObserving = () => {
      observer.disconnect()
      mutations.disconnect()
      controller.abort()
      stopObserving = undefined
    }
    observer.observe(element)
    for (const child of Array.from(element.children)) observer.observe(child)
    mutations.observe(element, { childList: true })
  }

  element.addEventListener('scroll', handleScroll, { passive: true })

  return {
    dispose: () => {
      lastAppliedTop = null
      stopObserving?.()
      element.removeEventListener('scroll', handleScroll)
    }
  }
}

export function clearSavedScrollPositions(): void {
  savedScrollTops.clear()
}

export function useSavedScrollRestoration(key: string): {
  scrollRef: (element: HTMLElement | null) => void
  resetScroll: () => void
} {
  const elementRef = useRef<HTMLElement | null>(null)
  const handleRef = useRef<ScrollRestorationHandle | null>(null)

  const scrollRef = useCallback(
    (element: HTMLElement | null): void => {
      handleRef.current?.dispose()
      handleRef.current = null
      elementRef.current = element
      if (!element) return
      handleRef.current = attachScrollRestoration(
        element,
        savedScrollTops.get(key) ?? 0,
        (top) => {
          savedScrollTops.set(key, top)
        }
      )
    },
    [key]
  )

  useEffect(() => () => {
    handleRef.current?.dispose()
    handleRef.current = null
  }, [])

  const resetScroll = useCallback((): void => {
    savedScrollTops.set(key, 0)
    handleRef.current?.dispose()
    handleRef.current = null
    if (elementRef.current) {
      elementRef.current.scrollTop = 0
      handleRef.current = attachScrollRestoration(elementRef.current, 0, (top) => {
        savedScrollTops.set(key, top)
      })
    }
  }, [key])

  return { scrollRef, resetScroll }
}
