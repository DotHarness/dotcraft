import { fireEvent, render, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { jumpToEntry } from '../components/conversation/turnNavigation/turnJump'
import { useTurnNavigationKeyboard } from '../components/conversation/turnNavigation/useTurnNavigationKeyboard'
import type { TurnNavigationEntry } from '../components/conversation/turnNavigation/navigationIndex'
import type { ScrollToLoadedTurn } from '../components/conversation/turnNavigation/turnReveal'
import { openThreadHistoryAround } from '../stores/threadHistoryStore'

vi.mock('../stores/threadHistoryStore', () => ({ openThreadHistoryAround: vi.fn() }))

function entry(turnId: string): TurnNavigationEntry {
  return {
    turnId, key: turnId, id: `${turnId}:user`, position: null, previewFailed: false, outputs: [],
    content: { userItemId: 'user', label: '', response: '', automation: false, bookmarkable: true }
  }
}

it('cancels a pending keyboard history jump on scrub without reading unloaded scrub positions', async () => {
  const { container } = render(<div data-turn-id="current"><div data-user-message-id="user" /></div>)
  const old = { ...entry('old'), position: { backwardsCursor: 'cursor', offset: 1 } }
  const page = Promise.withResolvers<string>()
  vi.mocked(openThreadHistoryAround).mockReturnValueOnce(page.promise)
  const scroll = vi.fn<ScrollToLoadedTurn>()
  const jump = (target: TurnNavigationEntry) => jumpToEntry(container, 'thread', target, 'jump', scroll)
  renderHook(() => useTurnNavigationKeyboard({ current: container }, { current: [old, entry('current')] }, jump))
  fireEvent.keyDown(container, { altKey: true, key: 'ArrowUp' })
  const signal = vi.mocked(openThreadHistoryAround).mock.calls[0][2]!
  expect(signal.aborted).toBe(false)
  await jumpToEntry(container, 'thread', { ...old, turnId: 'earlier' }, 'scrub', scroll)
  expect(signal.aborted).toBe(true)
  page.resolve('old')
  await page.promise
  expect(openThreadHistoryAround).toHaveBeenCalledTimes(1)
  expect(scroll).not.toHaveBeenCalled()
})

it('waits for the requested message after loading the page and mounting the row', async () => {
  vi.useFakeTimers()
  const { container } = render(<div />)
  const old = { ...entry('old'), position: { backwardsCursor: 'cursor', offset: 1 } }
  vi.mocked(openThreadHistoryAround).mockResolvedValueOnce('old')
  const row = document.createElement('div')
  row.dataset.turnId = 'old'
  const scroll = vi.fn<ScrollToLoadedTurn>(async () => container.appendChild(row))
  const jump = jumpToEntry(container, 'thread', old, 'jump', scroll)
  await vi.advanceTimersByTimeAsync(100)
  expect(scroll).toHaveBeenCalledOnce()
  const message = row.appendChild(document.createElement('div'))
  message.dataset.userMessageId = 'user'
  message.scrollIntoView = vi.fn()
  await vi.advanceTimersByTimeAsync(100)
  await jump
  expect(message.scrollIntoView).toHaveBeenCalledOnce()
})

it('does not pull the viewport back when a previous virtual mount finishes later', async () => {
  const { container, getByTestId } = render(
    <div data-turn-id="new"><div data-user-message-id="user" data-testid="latest" /></div>
  )
  const latest = getByTestId('latest')
  latest.scrollIntoView = vi.fn()
  const mounting = Promise.withResolvers<HTMLElement>()
  const scroll = vi.fn<ScrollToLoadedTurn>(() => mounting.promise)
  const pending = jumpToEntry(container, 'thread', entry('old'), 'scrub', scroll)
  await jumpToEntry(container, 'thread', entry('new'), 'jump', scroll)
  const stale = container.appendChild(document.createElement('div'))
  stale.dataset.turnId = 'old'
  const message = stale.appendChild(document.createElement('div'))
  message.dataset.userMessageId = 'user'
  message.scrollIntoView = vi.fn()
  mounting.resolve(stale)
  await pending
  expect(scroll.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(message.scrollIntoView).not.toHaveBeenCalled()
  expect(latest.scrollIntoView).toHaveBeenCalledOnce()
})

it('does not use an unrelated message or run a stale drift correction', async () => {
  vi.useFakeTimers()
  const { container, getByTestId } = render(
    <div data-turn-id="first">
      <div data-user-message-id="user" data-testid="first" />
      <div data-user-message-id="other" data-testid="other" />
    </div>
  )
  const first = getByTestId('first')
  first.scrollIntoView = vi.fn()
  first.getBoundingClientRect = () => new DOMRect(0, 60, 10, 10)
  getByTestId('other').scrollIntoView = vi.fn()
  await jumpToEntry(container, 'thread', entry('first'), 'jump')
  const target = entry('first')
  target.content!.userItemId = 'missing'
  const pending = jumpToEntry(container, 'thread', target, 'scrub')
  await vi.advanceTimersByTimeAsync(1800)
  await pending
  expect(first.scrollIntoView).toHaveBeenCalledOnce()
  expect(getByTestId('other').scrollIntoView).not.toHaveBeenCalled()
})
