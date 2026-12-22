import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoScroll } from '../hooks/useAutoScroll'
import { LocaleProvider } from '../contexts/LocaleContext'
import { TurnActivitySummary } from '../components/conversation/TurnActivitySummary'
import { TaskWakeLine } from '../components/conversation/ResponseLeadingTurn'
import { clearDesktopPluginBackgroundTaskPresenters, registerDesktopPluginBackgroundTaskPresenter } from '../plugins/desktopPluginBackgroundTasks'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { useToolCallRevealStore } from '../stores/toolCallRevealStore'

function summary(threadId: string, turnId = 'turn') {
  return <LocaleProvider loadSettings={false}>
    <TurnActivitySummary threadId={threadId} turnId={turnId} status="worked" collapsible>
      {() => <button type="button">Process action</button>}
    </TurnActivitySummary>
  </LocaleProvider>
}

beforeEach(() => {
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
  useWorkspaceProjectsStore.setState({ foregroundProjectId: 'workspace-a' })
  useToolCallRevealStore.setState({ request: null, target: null })
})

describe('turn activity scroll anchor', () => {
  const observers = new Map<Element, () => void>()
  let viewport: ReturnType<typeof useAutoScroll>

  function Transcript(): JSX.Element {
    viewport = useAutoScroll(2)
    return <div ref={viewport.scrollRef} style={{ overflowY: 'auto' }}>
      <div>
        <div data-turn-id="one">{summary('thread', 'one')}</div>
        <div data-turn-id="two">{summary('thread', 'two')}</div>
      </div>
    </div>
  }

  function setup() {
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class {
      constructor(readonly notify: () => void) {}
      observe(target: Element): void { observers.set(target, this.notify) }
      disconnect(): void {
        for (const [target, notify] of observers) if (notify === this.notify) observers.delete(target)
      }
    })
    render(<Transcript />)
    const el = viewport.scrollRef.current!
    Object.defineProperty(el, 'clientHeight', { value: 100 })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 500 })
    act(viewport.scrollToBottom)
    const [first, second] = screen.getAllByRole('button', { expanded: false })
    const resize = (header: HTMLElement): void => {
      act(() => { observers.get(header.closest('[data-turn-id]')!)?.() })
    }
    return { el, first, second, resize, controller: viewport.scrollController }
  }

  afterEach(() => {
    observers.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('keeps the original header anchored on repeated activation, then yields to a different header and pointer', () => {
    const { el, first, second, resize, controller } = setup()
    const user = vi.fn()
    controller.subscribeUserScroll(user)
    let top = 80
    vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 50, 20))
    fireEvent.click(first)
    top = 40
    fireEvent.keyDown(first, { key: 'Enter' })
    fireEvent.click(first)
    resize(first)
    expect(el.scrollTop).toBe(360)
    fireEvent.scroll(el)
    expect(user).not.toHaveBeenCalled()
    fireEvent.click(second)
    resize(first)
    expect(el.scrollTop).toBe(360)
    expect(controller.isHeld()).toBe(true)
    fireEvent.pointerDown(el, { pointerType: 'mouse', button: 0 })
    expect(controller.isHeld()).toBe(false)
    expect(controller.isFollowingBottom()).toBe(false)
  })

  it('waits at least 350ms and until the turn settles, without following the expanded body', () => {
    const { el, first, resize, controller } = setup()
    fireEvent.click(first)
    Object.defineProperty(el, 'scrollHeight', { value: 700 })
    act(() => { observers.get(el)?.() })
    expect(el.scrollTop).toBe(400)
    act(() => { vi.advanceTimersByTime(330) })
    resize(first)
    act(() => { vi.advanceTimersByTime(30) })
    expect(controller.isHeld()).toBe(true)
    act(() => { vi.advanceTimersByTime(20) })
    expect(controller.isHeld()).toBe(false)
    expect(controller.isFollowingBottom()).toBe(false)
  })

  it('releases continuous measurement at 700ms and keeps following if still at the end', () => {
    const { first, resize, controller } = setup()
    fireEvent.click(first)
    act(() => { vi.advanceTimersByTime(330) })
    for (let i = 0; i < 9; i++) {
      resize(first)
      act(() => { vi.advanceTimersByTime(40) })
    }
    expect(controller.isHeld()).toBe(true)
    act(() => { vi.advanceTimersByTime(10) })
    expect(controller.isHeld()).toBe(false)
    expect(controller.isFollowingBottom()).toBe(true)
  })
})

describe('turn activity disclosure', () => {
  it('restores a user choice synchronously without mounting another identity’s folded body', () => {
    const first = render(summary('thread-a'))
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
    first.unmount()

    const restored = render(summary('thread-a'))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Process action' })).toBeInTheDocument()
    restored.rerender(summary('thread-b'))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
    restored.rerender(summary('thread-a', 'another-turn'))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    restored.rerender(summary('thread-a'))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()

    act(() => useWorkspaceProjectsStore.setState({ foregroundProjectId: 'workspace-b' }))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
  })

  it('hides the header during ordinary working turns and collapses in place when worked', () => {
    const collapseListener = vi.fn()
    const startedAt = '2026-06-10T12:00:00.000Z'
    const completedAt = '2026-06-10T12:00:09.000Z'
    const { container, rerender } = render(
      <LocaleProvider loadSettings={false}>
        <TurnActivitySummary threadId="thread-live" turnId="turn-live" status="working" startedAt={startedAt}>
          <button type="button">Live tool row</button>
        </TurnActivitySummary>
      </LocaleProvider>
    )
    container.addEventListener('dc-turn-collapse', collapseListener)

    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByText(/Working/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Live tool row' }).closest('[inert]')).toBeNull()

    rerender(
      <LocaleProvider loadSettings={false}>
        <TurnActivitySummary
          threadId="thread-live"
          turnId="turn-live"
          status="worked"
          collapsible
          startedAt={startedAt}
          completedAt={completedAt}
        >
          <button type="button">Live tool row</button>
        </TurnActivitySummary>
      </LocaleProvider>
    )

    expect(screen.getByRole('button', { name: /Worked for 9s/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Live tool row', hidden: true }).closest('[inert]')).not.toBeNull()
    expect(collapseListener).toHaveBeenCalledTimes(1)
  })

  it('identifies what woke a turn while it runs, once it folds, and when it is stopped', () => {
    const wake = { kind: 'terminal' as const, label: 'npm run build', taskId: 'call-build', status: 'completed' }
    const woken = (status: 'working' | 'worked' | 'stopped'): JSX.Element => (
      <LocaleProvider loadSettings={false}>
        <TurnActivitySummary threadId="thread-woken" turnId="turn-woken" taskWake={wake} status={status} collapsible={status === 'worked'}>
          <span>Process</span>
        </TurnActivitySummary>
      </LocaleProvider>
    )
    const { rerender } = render(woken('working'))
    expect(screen.getByRole('button', { name: /npm run build/ })).not.toHaveAttribute('aria-expanded')

    rerender(woken('worked'))
    expect(screen.getByRole('button', { name: /npm run build/ })).toHaveAttribute('aria-expanded', 'false')

    rerender(woken('stopped'))
    expect(screen.getByRole('status', { name: /npm run build/ })).toBeInTheDocument()
  })

  it('isolates a throwing plugin task icon inside an error boundary and resets when the presenter changes', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { })
    try {
      const HealthyIcon = (): JSX.Element => <svg data-testid="healthy-plugin-icon" />
      const ThrowingIcon = (): JSX.Element => {
        throw new Error('broken plugin icon')
      }
      registerDesktopPluginBackgroundTaskPresenter('p1', 'job', { icon: HealthyIcon })
      const disposeBroken = registerDesktopPluginBackgroundTaskPresenter('p2', 'job', { icon: ThrowingIcon })
      const wake = { kind: 'task:job' as const, label: 'Build', taskId: 'job_1', status: 'completed', displayText: 'Build finished' }

      const { container } = render(
        <LocaleProvider loadSettings={false}>
          <TaskWakeLine
            threadId="thread-a"
            wake={wake}
            notice={{ id: 'u1', type: 'userMessage', status: 'completed', text: 'Build finished', triggerKind: 'task:job' }}
          />
          <TurnActivitySummary threadId="thread-a" turnId="turn-1" status="worked" collapsible taskWake={wake}>
            <span>Process</span>
          </TurnActivitySummary>
        </LocaleProvider>
      )

      expect(screen.getByText('Build finished')).toBeInTheDocument()
      expect(screen.queryByTestId('healthy-plugin-icon')).toBeNull()
      expect(container.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2)

      act(() => disposeBroken())
      expect(screen.getAllByTestId('healthy-plugin-icon')).toHaveLength(2)
    } finally {
      clearDesktopPluginBackgroundTaskPresenters()
      errorSpy.mockRestore()
    }
  })
})
