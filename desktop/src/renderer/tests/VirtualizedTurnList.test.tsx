import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { useAutoScroll } from '../hooks/useAutoScroll'
import {
  VirtualizedTurnList,
  type VirtualizedTurnListHandle
} from '../components/conversation/virtualization/VirtualizedTurnList'
import type { TurnVirtualEntry } from '../components/conversation/virtualization/turnVirtualLayout'

function makeEntries(count: number): TurnVirtualEntry[] {
  return Array.from({ length: count }, (_, idx) => ({
    key: `t-${idx}`,
    turnId: `t-${idx}`,
    estimatedHeightPx: 200
  }))
}

function VirtualListHarness({
  entries,
  onHandle
}: {
  entries: readonly TurnVirtualEntry[]
  onHandle?: (handle: VirtualizedTurnListHandle | null) => void
}): JSX.Element {
  const { scrollRef, scrollController } = useAutoScroll(entries.length)
  return (
    <div ref={scrollRef} data-testid="scroller" style={{ height: 600, overflowY: 'auto' }}>
      <VirtualizedTurnList
        cacheKey="virtual-list-test"
        entries={entries}
        scrollController={scrollController}
        handleRef={onHandle}
        renderEntry={(entry) => (
          <div data-turn-id={entry.turnId} style={{ height: 200 }}>
            Turn {entry.turnId}
          </div>
        )}
      />
    </div>
  )
}

describe('VirtualizedTurnList', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('mounts only a bounded window of turns near the viewport', () => {
    const entries = makeEntries(60)
    const { container } = render(<VirtualListHarness entries={entries} />)
    const scroller = screen.getByTestId('scroller')
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 12000 })
    scroller.scrollTop = 11400
    act(() => {
      scroller.dispatchEvent(new Event('scroll'))
    })

    const renderedTurns = container.querySelectorAll('[data-turn-id]')
    expect(renderedTurns.length).toBeGreaterThan(0)
    expect(renderedTurns.length).toBeLessThan(25)
    expect(screen.queryByText('Turn t-0')).toBeNull()
    expect(screen.getByText('Turn t-59')).toBeInTheDocument()
  })

  it('mounts and scrolls to an off-screen turn via scrollToTurn', async () => {
    const entries = makeEntries(60)
    let handle: VirtualizedTurnListHandle | null = null
    render(<VirtualListHarness entries={entries} onHandle={(next) => { handle = next }} />)
    const scroller = screen.getByTestId('scroller')
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 12000 })
    scroller.scrollTop = 11400
    act(() => {
      scroller.dispatchEvent(new Event('scroll'))
    })

    expect(screen.queryByText('Turn t-2')).toBeNull()

    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView
    })

    let pending: Promise<HTMLElement | null> | null = null
    act(() => {
      pending = handle!.scrollToTurn('t-2', { align: 'start', behavior: 'instant' })
    })
    let target: HTMLElement | null = null
    await act(async () => {
      target = await pending
    })

    expect(target).not.toBeNull()
    expect(screen.getByText('Turn t-2')).toBeInTheDocument()
    expect(scrollIntoView).toHaveBeenCalled()
  })
})
