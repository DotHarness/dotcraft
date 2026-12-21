import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { clearTranscriptViewportPositions, useTranscriptViewport } from '../hooks/useTranscriptViewport'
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
  onHandle,
  onRender,
  responseHosts
}: {
  entries: readonly TurnVirtualEntry[]
  onRender?: (id: string) => void
  responseHosts?: ReadonlyMap<string, string>
  onHandle?: (handle: VirtualizedTurnListHandle | null) => void
}): JSX.Element {
  const { scrollRef, scrollController } = useTranscriptViewport(entries.length, 'virtual-list-test')
  return (
    <div ref={scrollRef} data-testid="scroller" style={{ height: 600, overflowY: 'auto' }}>
      <VirtualizedTurnList
        cacheKey="virtual-list-test"
        entries={entries}
        scrollController={scrollController}
        handleRef={onHandle}
        responseHosts={responseHosts}
        renderEntry={(entry) => {
          onRender?.(entry.turnId)
          return <button>Turn {entry.turnId}</button>
        }}
      />
    </div>
  )
}

describe('VirtualizedTurnList', () => {
  let count: number
  beforeEach(() => {
    count = 60
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => count * 200)
  })

  function scrollUp(top: number): void {
    const scroller = screen.getByTestId('scroller')
    act(() => {
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: top - scroller.scrollTop }))
      scroller.scrollTop = top
      scroller.dispatchEvent(new Event('scroll'))
    })
  }

  afterEach(() => {
    clearTranscriptViewportPositions()
    vi.restoreAllMocks()
  })

  it('mounts a bounded window from the first render', () => {
    const rendered = new Set<string>()
    render(<VirtualListHarness entries={makeEntries(count)} onRender={id => rendered.add(id)} />)
    expect(rendered.size).toBeLessThan(10)
    expect(rendered.has('t-59')).toBe(true)
  })

  it('keeps the selected text and keyboard focus when scrolling out of the window', () => {
    render(<VirtualListHarness entries={makeEntries(count)} />)
    const focused = screen.getByText('Turn t-58')
    const selected = screen.getByText('Turn t-59')
    const selection = document.getSelection()!
    act(() => {
      focused.focus()
      selection.selectAllChildren(selected)
      document.dispatchEvent(new Event('selectionchange'))
    })
    scrollUp(200)
    expect(screen.getByText('Turn t-1')).toBeInTheDocument()
    expect(focused).toHaveFocus()
    expect(selection.toString()).toBe('Turn t-59')
    act(() => {
      focused.blur()
      selection.removeAllRanges()
      document.dispatchEvent(new Event('selectionchange'))
    })
    expect(selected).not.toBeInTheDocument()
  })

  it('preserves focus while a streaming reply grows across the overscan edge before measurement', () => {
    const entries = [
      { key: 'first', turnId: 'first', estimatedHeightPx: 2800 },
      { key: 'reply', turnId: 'reply', estimatedHeightPx: 100 }
    ]
    const view = render(<VirtualListHarness entries={entries} />)
    const scroller = screen.getByTestId('scroller')
    const list = scroller.firstElementChild!
    const first = screen.getByRole('button', { name: 'Turn first' })
    let growth = 0
    // The in-flow reply grows immediately, but its spacer still reserves the last measured height.
    vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => {
      const inFlow = list.querySelector('[data-row-key="reply"]:not([data-retained])')
      return new DOMRect(0, -scroller.scrollTop, 800, 2900 + (inFlow ? growth : 0))
    })
    vi.spyOn(scroller, 'scrollHeight', 'get').mockImplementation(() => 2940 + growth)
    scrollUp(1800)
    act(() => first.focus())
    growth = 200
    view.rerender(<VirtualListHarness entries={[...entries]} />)
    expect(first).toHaveFocus()
  })

  it('keeps scrolling when an image loads before its row is remeasured', () => {
    let growth = 0
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const scroll = this.closest<HTMLElement>('[data-testid="scroller"]')
      if (!scroll) return new DOMRect()
      if (this === scroll) return new DOMRect(0, 0, 800, 600)
      const slot = this.closest<HTMLElement>('[data-row-key]')
      if (!slot) return new DOMRect(0, -scroll.scrollTop, 800, count * 200)
      const index = Number(slot.dataset.rowKey!.slice(2))
      const inFlow = scroll.querySelector('[data-row-key="t-3"]:not([data-retained])')
      const shift = index > 3 && inFlow && !slot.hasAttribute('data-retained') ? growth : 0
      return new DOMRect(0, index * 200 + shift - scroll.scrollTop, 800, index === 3 ? 200 + growth : 200)
    })
    render(<VirtualListHarness entries={makeEntries(count)} />)
    scrollUp(760)
    const focused = screen.getByText('Turn t-4')
    act(() => focused.focus())
    growth = 690
    scrollUp(1440)
    expect(focused).toHaveFocus()
    scrollUp(3000)
    expect(screen.getByText('Turn t-15')).toBeInTheDocument()
  })

  it('restores the reading window when the thread grew while hidden', () => {
    const first = render(<VirtualListHarness entries={makeEntries(count)} />)
    scrollUp(3000)
    expect(screen.getByText('Turn t-15')).toBeInTheDocument()
    first.unmount()
    count += 10
    const rendered = new Set<string>()
    render(<VirtualListHarness entries={makeEntries(count)} onRender={id => rendered.add(id)} />)
    expect(screen.getByText('Turn t-15')).toBeInTheDocument()
    expect(rendered.has('t-69')).toBe(false)
  })

  it('reveals the host of a merged reply instead of the original prompt', async () => {
    let handle: VirtualizedTurnListHandle | null = null
    const scroll = vi.fn()
    const original = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scroll
    try {
      render(<VirtualListHarness entries={makeEntries(count)} onHandle={next => { handle = next }}
        responseHosts={new Map([['t-1', 't-2']])} />)
      let pending: Promise<HTMLElement | null>
      act(() => { pending = handle!.scrollToTurn('t-1', { response: true }) })
      const target = await pending!
      expect(target).toContainElement(screen.getByText('Turn t-2'))
      expect(scroll.mock.contexts[0]).toBe(target)
    } finally {
      HTMLElement.prototype.scrollIntoView = original
    }
  })
})
