import { holdFollowBottom, writeTranscriptScrollTop } from '../../hooks/useAutoScroll'
import { zoomOf } from './virtualization/turnViewport'

const anchors = new WeakMap<HTMLElement, {
  header: HTMLElement
  renew: () => void
  stop: () => void
}>()

export function anchorTurnActivity(header: HTMLElement): (() => void) | undefined {
  let parent = header.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  if (!parent) return
  const container = parent
  const active = anchors.get(container)
  if (active?.header === header) {
    active.renew()
    return active.stop
  }
  active?.stop()

  const top = header.getBoundingClientRect().top
  const abort = new AbortController()
  const release = holdFollowBottom(container, stop)
  let frame = 0
  let timeout = 0
  let deadline = 0
  let lastResize = -Infinity

  function stop(): void {
    if (abort.signal.aborted) return
    abort.abort()
    cancelAnimationFrame(frame)
    window.clearTimeout(timeout)
    observer.disconnect()
    anchors.delete(container)
    release()
  }

  function align(): void {
    if (!header.isConnected) return stop()
    const drift = (header.getBoundingClientRect().top - top) / zoomOf(container)
    writeTranscriptScrollTop(container, container.scrollTop + drift)
  }

  function finish(): void {
    const remaining = Math.min(lastResize + 50, deadline) - performance.now()
    if (remaining > 0) timeout = window.setTimeout(finish, Math.ceil(remaining))
    else stop()
  }

  function renew(): void {
    window.clearTimeout(timeout)
    deadline = performance.now() + 700
    timeout = window.setTimeout(finish, 350)
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(align)
  }

  const observer = new ResizeObserver(() => {
    lastResize = performance.now()
    cancelAnimationFrame(frame)
    align()
    if (!abort.signal.aborted) frame = requestAnimationFrame(align)
  })
  const turn = header.closest('[data-turn-id]') ?? header.parentElement?.parentElement
  if (turn) observer.observe(turn)

  function interrupt(event: Event): void {
    if (event.target instanceof Node && header.contains(event.target) && (
      (event.type === 'pointerdown' && (event as PointerEvent).button === 0) ||
      (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' '))
    )) renew()
    else stop()
  }

  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    container.addEventListener(type, interrupt, { passive: true, signal: abort.signal })
  }
  anchors.set(container, { header, renew, stop })
  renew()
  return stop
}
