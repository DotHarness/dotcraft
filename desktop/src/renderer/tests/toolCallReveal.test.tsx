import { act, render, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { beginTurnReveal, type ScrollToLoadedTurn } from '../components/conversation/turnNavigation/turnReveal'
import { useToolCallReveal } from '../hooks/useToolCallReveal'
import { useConversationStore } from '../stores/conversationStore'
import { applyThreadHistoryHead, beginThreadHistory } from '../stores/threadHistoryStore'
import { useThreadStore } from '../stores/threadStore'
import { requestToolCallReveal, useToolCallRevealStore } from '../stores/toolCallRevealStore'

beforeEach(() => {
  vi.useFakeTimers()
  useThreadStore.setState({ activeThreadId: 'thread' })
  useConversationStore.setState({ turns: [{
    id: 'source', threadId: 'thread', status: 'completed', startedAt: '',
    items: [{ id: 'item', type: 'toolCall', status: 'completed', createdAt: '', toolCallId: 'call' }]
  }] })
  beginThreadHistory('thread')
  applyThreadHistoryHead('thread', [{ id: 'source' }], null)
  requestToolCallReveal('thread', { callId: 'call' })
})

function reveal() {
  const { container, getByTestId } = render(<div data-turn-id="source" data-testid="original" />)
  const original = getByTestId('original')
  original.scrollIntoView = vi.fn()
  const host = document.createElement('div')
  host.dataset.turnId = 'host'
  const scroll = vi.fn<ScrollToLoadedTurn>(async () => container.appendChild(host))
  renderHook(() => useToolCallReveal({ current: container }, scroll), {
    wrapper: ({ children }) => <LocaleProvider loadSettings={false}>{children}</LocaleProvider>
  })
  return { container, original, host, scroll }
}

it('mounts the response host even with a mounted source bubble and waits for the matching call', async () => {
  const { original, host, scroll } = reveal()
  await act(async () => vi.advanceTimersByTimeAsync(100))
  expect(scroll).toHaveBeenCalledWith('source', expect.objectContaining({ response: true }))
  const call = host.appendChild(document.createElement('div'))
  call.dataset.callId = 'call'
  call.scrollIntoView = vi.fn()
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(call.scrollIntoView).toHaveBeenCalledOnce()
  expect(original.scrollIntoView).not.toHaveBeenCalled()
  expect(useToolCallRevealStore.getState().request).toBeNull()
})

it('does not fall back to the source turn when the call fails to mount', async () => {
  const { original } = reveal()
  await act(async () => vi.advanceTimersByTimeAsync(2200))
  expect(original.scrollIntoView).not.toHaveBeenCalled()
  expect(useToolCallRevealStore.getState().request).toBeNull()
})

it('yields to another navigation while disclosure is settling', async () => {
  const { container, host, scroll } = reveal()
  const call = host.appendChild(document.createElement('div'))
  call.dataset.callId = 'call'
  call.scrollIntoView = vi.fn()
  await act(async () => vi.advanceTimersByTimeAsync(100))
  act(() => { beginTurnReveal(container) })
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(scroll.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(call.scrollIntoView).not.toHaveBeenCalled()
  expect(useToolCallRevealStore.getState().target).toBeNull()
})
