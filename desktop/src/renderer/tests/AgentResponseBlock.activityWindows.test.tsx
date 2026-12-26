import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentResponseBlock } from '../components/conversation/AgentResponseBlock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConversationFindSurface } from '../find/ConversationFindSurface'
import { useFindStore } from '../stores/findStore'
import { useToolCallRevealStore } from '../stores/toolCallRevealStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useUIStore } from '../stores/uiStore'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'
import { coreToolFields } from './testToolPresentation'

const observed = new Map<Element, IntersectionObserverCallback>()

beforeEach(() => {
  installDesktopApiMock({})
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
  useUIStore.getState().setShowThinkingContent(false)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(readonly callback: IntersectionObserverCallback) {}
    observe(element: Element) { observed.set(element, this.callback) }
    unobserve(element: Element) { observed.delete(element) }
    disconnect() {
      for (const [element, callback] of observed) if (callback === this.callback) observed.delete(element)
    }
  })
})

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  useFindStore.getState().closeFind()
  useToolCallRevealStore.setState({ target: null })
  vi.unstubAllGlobals()
  observed.clear()
})

function move(isIntersecting: boolean, height = 360): void {
  act(() => {
    for (const [target, notify] of observed) {
      notify([{ target, isIntersecting, boundingClientRect: new DOMRect(0, 0, 500, height) }] as IntersectionObserverEntry[], {} as IntersectionObserver)
    }
  })
}

function tool(i: number): ConversationItem {
  return {
    id: 'tool-' + i, type: 'toolCall', status: 'completed', createdAt: '',
    toolName: 'ReadFile', toolCallId: 'call-' + i, ...coreToolFields('ReadFile'),
    arguments: { path: 'file-' + i }, result: 'ok', success: true
  }
}

function transcript(items: ConversationItem[], status: ConversationTurn['status'] = 'completed') {
  const turn = { id: 'turn', threadId: 'thread', status, items, startedAt: '' }
  return <LocaleProvider loadSettings={false}>
    <div data-testid="message-stream" data-turn-id="turn">
      <ConversationFindSurface threadId="thread" turns={[turn]} getContainer={() => document.body} contentKey={items.length} />
      <AgentResponseBlock turn={turn} isRunning={status === 'running' || status === 'waitingApproval'} />
    </div>
  </LocaleProvider>
}

const call = (index: number) => document.querySelector<HTMLElement>(`[data-call-id="call-${index}"]`)

function reveal(index: number): void {
  act(() => useToolCallRevealStore.setState({
    target: { threadId: 'thread', turnId: 'turn', callId: 'call-' + index, nonce: 1 }
  }))
}

it('counts visible children only after a merged row opens and keeps interaction across the threshold', () => {
  const items = Array.from({ length: 47 }, (_, i) => tool(i))
  items.push({ id: 'hidden', type: 'reasoningContent', status: 'completed', createdAt: '', reasoning: 'hidden' })
  const { rerender } = render(transcript(items))
  expect(call(0)).toBeNull()
  fireEvent.click(screen.getByRole('button', { expanded: false }))
  const first = call(0)!
  fireEvent.click(first.querySelector('summary')!)
  move(false)
  expect(call(46)).not.toBeNull()

  rerender(transcript([...items, tool(47)]))
  const focus = call(12)!.querySelector('summary')!
  act(() => focus.focus())
  const range = document.createRange()
  range.selectNodeContents(call(24)!)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  move(false)
  expect(call(0)).toBe(first)
  expect(first).toHaveAttribute('open')
  expect(focus).toHaveFocus()
  expect(document.getSelection()!.toString()).not.toBe('')
  expect(call(47)).toBeNull()
  reveal(47)
  expect(call(47)).toHaveAttribute('open')
})

it('restores only targeted activity through Find and a folded tool reveal, without hiding the final answer', () => {
  const items = Array.from({ length: 24 }, (_, i): ConversationItem[] => [
    { id: 'note-' + i, type: 'agentMessage', phase: 'commentary', text: 'Progress ' + i, status: 'completed', createdAt: '' },
    tool(i * 2), tool(i * 2 + 1)
  ]).flat()
  items.push({ id: 'answer', type: 'agentMessage', phase: 'final', text: 'Done', status: 'completed', createdAt: '' })
  render(transcript(items))
  const fold = screen.getByRole('button', { expanded: false })
  fireEvent.click(fold)
  const segments = () => document.querySelectorAll('[data-find-segment]')
  move(false, 0)
  expect(segments()).toHaveLength(25)
  move(false)
  expect(segments()).toHaveLength(1)
  expect(document.querySelector('[data-find-segment="answer"]')).not.toBeNull()
  act(() => {
    const find = useFindStore.getState()
    find.openFind()
    find.setQuery('Progress 19')
    find.searchNow()
  })
  expect(document.querySelector('[data-find-segment="note-19"]')).not.toBeNull()
  expect(document.querySelector('[data-find-segment="note-1"]')).toBeNull()
  fireEvent.click(fold)
  reveal(3)
  expect(fold).toHaveAttribute('aria-expanded', 'true')
  expect(call(3)).toHaveAttribute('open')
  move(true)
  expect(segments()).toHaveLength(25)
})

it('keeps running and waiting work mounted', () => {
  const items = Array.from({ length: 48 }, (_, i) => tool(i))
  const { rerender } = render(transcript(items, 'running'))
  fireEvent.click(screen.getByRole('button', { expanded: false }))
  move(false)
  expect(call(47)).not.toBeNull()
  rerender(transcript(items, 'waitingApproval'))
  move(false)
  expect(call(47)).not.toBeNull()
})

it('skips pending approvals and commands running after turn completion', () => {
  const items = Array.from({ length: 48 }, (_, i) => tool(i))
  items[0].approvalRequestId = 'pending'
  items.push({ ...tool(48), ...coreToolFields('Exec'), toolName: 'Exec', terminalRunning: true, terminalSessionId: 'terminal', terminalBackgrounded: true })
  const { rerender } = render(transcript(items))
  fireEvent.click(screen.getByRole('button', { expanded: false, name: /files/i }))
  const video = call(12)!.appendChild(document.createElement('video'))
  expect(call(47)).not.toBeNull()
  move(false)
  expect(video).toBeInTheDocument()
  expect(call(0)).not.toBeNull()
  expect(call(48)).not.toBeNull()
  expect(call(47)).toBeNull()
  rerender(transcript(items.map(item => item.id === 'tool-47' ? { ...item, approvalRequestId: 'review' } : item)))
  expect(call(47)).not.toBeNull()
})
