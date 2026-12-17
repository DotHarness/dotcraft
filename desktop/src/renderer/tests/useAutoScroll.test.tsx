import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { holdFollowBottom, isProgrammaticScrollPosition, useAutoScroll } from '../hooks/useAutoScroll'

let resize: () => void
let viewport: ReturnType<typeof useAutoScroll>

function Transcript({ count = 1 }: { count?: number }): JSX.Element {
  viewport = useAutoScroll(count)
  return <div ref={viewport.scrollRef} tabIndex={0}>
    <div data-testid="content"><textarea /><button type="button">Action</button></div>
    {viewport.showScrollButton && <button onClick={viewport.jumpToBottom}>Latest</button>}
  </div>
}

function setup() {
  const { rerender } = render(<Transcript />)
  const el = viewport.scrollRef.current!
  const controller = viewport.scrollController
  const user = vi.fn()
  const unsubscribe = controller.subscribeUserScroll(user)
  const height = (value: number): void => {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value })
  }
  const scroll = (top: number): void => {
    el.scrollTop = top
    fireEvent.scroll(el)
  }
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 })
  height(500)
  act(resize)
  return { el, controller, user, unsubscribe, height, scroll, rerender }
}

describe('useAutoScroll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe(): void {}
      disconnect(): void {}
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.reduceMotion
  })

  it('pins layout growth immediately, even when the previous write echoes after another resize', () => {
    const { el, height, user, controller } = setup()
    expect(el.scrollTop).toBe(400)
    height(620)
    fireEvent.scroll(el)
    expect(el.scrollTop).toBe(520)
    height(750)
    act(resize)
    expect(el.scrollTop).toBe(650)
    expect(controller.isFollowingBottom()).toBe(true)
    expect(user).not.toHaveBeenCalled()
  })

  it('stops on slight upward input before scroll delivery and resumes only going down within 24px', () => {
    const { el, controller, scroll, height, user, unsubscribe } = setup()
    fireEvent.wheel(el, { deltaY: -1 })
    expect(controller.isFollowingBottom()).toBe(false)
    scroll(399)
    expect(viewport.showScrollButton).toBe(false)
    height(530)
    act(resize)
    expect(el.scrollTop).toBe(399)
    expect(user).toHaveBeenCalledTimes(1)
    unsubscribe()
    fireEvent.wheel(el, { deltaY: 10 })
    scroll(405)
    expect(controller.isFollowingBottom()).toBe(false)
    scroll(406)
    expect(controller.isFollowingBottom()).toBe(true)
    expect(user).toHaveBeenCalledTimes(1)
    height(600)
    act(resize)
    expect(el.scrollTop).toBe(500)
  })

  it('keeps button visibility independent from following as the viewport reaches the end', () => {
    const { el, scroll, height, controller } = setup()
    fireEvent.wheel(el, { deltaY: -150 })
    scroll(288)
    expect(viewport.showScrollButton).toBe(false)
    scroll(287)
    expect(viewport.showScrollButton).toBe(true)
    height(387)
    act(resize)
    expect(viewport.showScrollButton).toBe(false)
    expect(controller.isFollowingBottom()).toBe(false)
  })

  it('does not interpret zoom, horizontal input or nested scrolling as transcript input', () => {
    const { el, user, controller } = setup()
    const inner = screen.getByTestId('content')
    inner.style.overflowY = 'auto'
    Object.defineProperty(inner, 'scrollHeight', { value: 100 })
    inner.scrollTop = 40
    fireEvent.wheel(el, { deltaY: -1, ctrlKey: true })
    fireEvent.wheel(el, { deltaY: -1, shiftKey: true })
    fireEvent.wheel(el, { deltaY: -1, deltaX: 5 })
    fireEvent.wheel(inner, { deltaY: -5 })
    fireEvent.keyDown(inner, { key: 'PageDown' })
    inner.scrollTop = 0
    inner.style.overscrollBehaviorY = 'contain'
    fireEvent.wheel(inner, { deltaY: -5 })
    expect(user).not.toHaveBeenCalled()
    expect(controller.isFollowingBottom()).toBe(true)
    inner.style.overscrollBehaviorY = 'auto'
    fireEvent.wheel(inner, { deltaY: -5 })
    expect(controller.isFollowingBottom()).toBe(false)
  })

  it('tracks single-finger vertical motion, not touch start, jitter, swipes or pinch', () => {
    const { el, user, controller, scroll } = setup()
    const finger = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY })
    fireEvent.touchStart(el, { touches: [finger(0, 0)] })
    fireEvent.touchMove(el, { touches: [finger(20, 10)] })
    fireEvent.touchStart(el, { touches: [finger(0, 0), finger(30, 0)] })
    fireEvent.touchMove(el, { touches: [finger(0, 20)] })
    fireEvent.touchStart(el, { touches: [finger(0, 0)] })
    fireEvent.touchMove(el, { touches: [finger(0, 3)] })
    expect(user).not.toHaveBeenCalled()
    fireEvent.touchMove(el, { touches: [finger(0, 10)] })
    scroll(350)
    expect(controller.isFollowingBottom()).toBe(false)
    fireEvent.touchMove(el, { touches: [finger(0, -30)] })
    scroll(390)
    expect(controller.isFollowingBottom()).toBe(true)
  })

  it('respects editable targets and button activation while recognizing keyboard paging', () => {
    const { el, user, controller, scroll } = setup()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowUp' })
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ', shiftKey: true })
    fireEvent.keyDown(el, { key: 'ArrowUp', repeat: true })
    expect(user).not.toHaveBeenCalled()
    fireEvent.keyDown(el, { key: ' ', shiftKey: true })
    scroll(200)
    expect(controller.isFollowingBottom()).toBe(false)
    el.focus()
    fireEvent.keyDown(el, { key: 'End' })
    act(() => { vi.advanceTimersByTime(270) })
    expect(el.scrollTop).toBe(400)
    expect(controller.isFollowingBottom()).toBe(true)
  })

  it('detects scrollbar movement but not clicks or height changes during pointer down', () => {
    const { el, user, controller, scroll, height } = setup()
    fireEvent.pointerDown(el, { pointerType: 'mouse', button: 0 })
    height(450)
    scroll(350)
    expect(user).not.toHaveBeenCalled()
    scroll(349)
    expect(controller.isFollowingBottom()).toBe(false)
    expect(user).toHaveBeenCalledTimes(1)
    scroll(350)
    expect(controller.isFollowingBottom()).toBe(true)
    fireEvent.pointerUp(el)
  })

  it('restores an absolute reading position and keeps compensation and delayed echoes out of user intent', () => {
    const { el, controller, user, height } = setup()
    act(() => viewport.restorePosition({ scrollTop: 80, followBottom: false }))
    expect(el.scrollTop).toBe(80)
    act(() => controller.adjustScrollTop(319))
    fireEvent.scroll(el)
    expect(controller.isFollowingBottom()).toBe(false)
    height(800)
    act(() => controller.compensateDistanceFromBottom(0))
    expect(isProgrammaticScrollPosition(el)).toBe(true)
    fireEvent.scroll(el)
    act(resize)
    expect(controller.isFollowingBottom()).toBe(false)
    expect(user).not.toHaveBeenCalled()
  })

  it('measures the next gesture from the compensated position even if its scroll echo was coalesced', () => {
    const { el, controller, scroll, user } = setup()
    act(() => {
      controller.holdViewport()
      controller.adjustScrollTop(-100)
    })
    fireEvent.wheel(el, { deltaY: 80 })
    scroll(380)
    expect(controller.isFollowingBottom()).toBe(true)
    expect(user).toHaveBeenCalledTimes(1)
    act(() => controller.compensateDistanceFromBottom(50))
    fireEvent.scroll(el)
    expect(controller.isFollowingBottom()).toBe(true)
    expect(user).toHaveBeenCalledTimes(1)
  })

  it('does not pin during a fold or re-enable following for an already paused reader', () => {
    const { el, controller, height } = setup()
    const release = holdFollowBottom(el)
    height(510)
    act(resize)
    expect(el.scrollTop).toBe(400)
    act(release)
    expect(controller.isFollowingBottom()).toBe(false)
    const close = holdFollowBottom(el)
    height(500)
    act(close)
    expect(controller.isFollowingBottom()).toBe(false)
  })

  it('settles an immediate send across frames without waiting for resize delivery', () => {
    const { el, height, scroll } = setup()
    fireEvent.wheel(el, { deltaY: -100 })
    scroll(300)
    act(viewport.scrollToBottom)
    expect(el.scrollTop).toBe(400)
    height(740)
    act(() => { vi.advanceTimersByTime(16) })
    expect(el.scrollTop).toBe(640)
  })

  it('animates explicit jumps against the moving end and yields to upward input', () => {
    const { el, scroll, user, height, rerender, controller } = setup()
    fireEvent.wheel(el, { deltaY: -300 })
    scroll(100)
    fireEvent.click(screen.getByRole('button', { name: 'Latest' }))
    expect(el.scrollTop).toBe(100)
    act(() => { vi.advanceTimersByTime(64) })
    expect(el.scrollTop).toBeGreaterThan(100)
    expect(el.scrollTop).toBeLessThan(400)
    height(600)
    act(resize)
    rerender(<Transcript count={2} />)
    act(() => { vi.advanceTimersByTime(32) })
    expect(el.scrollTop).toBeLessThan(500)
    expect(user).toHaveBeenCalledTimes(1)
    fireEvent.wheel(el, { deltaY: -1 })
    const paused = el.scrollTop
    act(() => { vi.advanceTimersByTime(300) })
    expect(el.scrollTop).toBe(paused)
    expect(controller.isFollowingBottom()).toBe(false)
    act(viewport.jumpToBottom)
    act(() => { vi.advanceTimersByTime(260) })
    expect(el.scrollTop).toBe(500)
    expect(controller.isFollowingBottom()).toBe(true)
  })

  it.each(['reduced motion', 'virtualized tail', 'near end'])('jumps immediately for %s', (reason) => {
    const { el, controller } = setup()
    act(() => viewport.restorePosition({ scrollTop: reason === 'near end' ? 376 : 100, followBottom: false }))
    if (reason === 'reduced motion') document.documentElement.dataset.reduceMotion = 'on'
    if (reason === 'virtualized tail') screen.getByTestId('content').append(Object.assign(document.createElement('div'), {
      className: 'dc-virtualized-turns-spacer'
    }))
    act(viewport.jumpToBottom)
    expect(el.scrollTop).toBe(400)
    expect(controller.isFollowingBottom()).toBe(true)
  })
})
