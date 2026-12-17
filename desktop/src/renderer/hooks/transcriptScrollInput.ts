type Direction = 'up' | 'down'

interface ScrollInputHandlers {
  onIntent: (direction: Direction) => void
  onDragStart: () => void
  jumpToBottom: () => void
}

export function trackTranscriptScrollInput(element: HTMLElement, handlers: ScrollInputHandlers) {
  const abort = new AbortController()
  const passive = { passive: true, signal: abort.signal }
  const scrolling = new WeakSet<HTMLElement>()
  let pending: { direction: Direction; at: number } | null = null
  let dragging = false
  let touch: Touch | null = null
  let vertical = false

  function nested(event: Event, direction: Direction): boolean {
    for (const node of event.composedPath()) {
      if (node === element) break
      if (!(node instanceof HTMLElement)) continue
      const style = getComputedStyle(node)
      const overflow = style.overflowY || style.overflow
      const scrollable = overflow === 'auto' || overflow === 'scroll'
      if (!scrollable && overflow !== 'hidden') continue
      const overscroll = style.overscrollBehaviorY || style.overscrollBehavior
      if (overscroll === 'contain' || overscroll === 'none') return true
      if (!scrollable) continue
      if (direction === 'up' ? node.scrollTop > 0 : node.scrollHeight - node.clientHeight - node.scrollTop > 1) return true
      if (event.type === 'wheel' && direction === 'down' && scrolling.has(node)) return true
    }
    return false
  }

  function intent(event: Event, direction: Direction): void {
    if (event.defaultPrevented || nested(event, direction)) return
    pending = { direction, at: performance.now() }
    handlers.onIntent(direction)
  }

  element.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    intent(event, event.deltaY < 0 ? 'up' : 'down')
  }, passive)

  element.addEventListener('keydown', (event) => {
    const { key, target } = event
    if (event.defaultPrevented || event.repeat) return
    const space = key === ' ' || key === 'Spacebar'
    if (target instanceof HTMLElement && target !== element && (
      target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]') ||
      (space && target.closest('button, [role="button"]'))
    )) return
    if (key === 'End' && target === element && element.ownerDocument.activeElement === element &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault()
      handlers.onIntent('down')
      handlers.jumpToBottom()
    } else if (key === 'ArrowUp' || key === 'PageUp' || key === 'Home' || (space && event.shiftKey)) {
      intent(event, 'up')
    } else if (key === 'ArrowDown' || key === 'PageDown' || key === 'End' || space) {
      intent(event, 'down')
    }
  }, { signal: abort.signal })

  element.addEventListener('touchstart', (event) => {
    vertical = false
    touch = event.touches.length === 1 ? event.touches[0] : null
  }, passive)
  element.addEventListener('touchmove', (event) => {
    const next = event.touches.length === 1 ? event.touches[0] : null
    if (!touch || !next || touch.identifier !== next.identifier) {
      touch = null
      return
    }
    const dx = Math.abs(next.clientX - touch.clientX)
    const dy = touch.clientY - next.clientY
    if (!vertical && Math.max(dx, Math.abs(dy)) < 8) return
    if (!vertical && dx >= Math.abs(dy)) {
      touch = null
      return
    }
    vertical = true
    touch = next
    if (dy !== 0) intent(event, dy < 0 ? 'up' : 'down')
  }, passive)
  const endTouch = (): void => { touch = null }
  element.addEventListener('touchend', endTouch, passive)
  element.addEventListener('touchcancel', endTouch, passive)

  element.addEventListener('pointerdown', (event) => {
    pending = null
    if (event.target !== element || event.pointerType !== 'mouse' || event.button !== 0) return
    dragging = true
    handlers.onDragStart()
  }, passive)
  const endDrag = (): void => { dragging = false }
  element.ownerDocument.addEventListener('pointerup', endDrag, passive)
  element.ownerDocument.addEventListener('pointercancel', endDrag, passive)

  element.addEventListener('scroll', ({ target }) => {
    if (target instanceof HTMLElement && target !== element) scrolling.add(target)
  }, { ...passive, capture: true })
  element.addEventListener('scrollend', ({ target }) => {
    if (target === element) pending = null
    else if (target instanceof HTMLElement) scrolling.delete(target)
  }, { ...passive, capture: true })

  return {
    movement(delta: number): Direction | null {
      if (!delta) return null
      const direction = delta < 0 ? 'up' : 'down'
      if (dragging) {
        handlers.onIntent(direction)
        return direction
      }
      if (pending?.direction !== direction || performance.now() - pending.at > 1000) return null
      pending.at = performance.now()
      return direction
    },
    reset(): void {
      pending = null
      dragging = false
    },
    dispose: () => abort.abort()
  }
}
