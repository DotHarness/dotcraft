import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MessageStream } from '../components/conversation/MessageStream'
import { ThreadCreatingContent } from '../components/conversation/ThreadCreatingContent'
import { UserMessageBlock } from '../components/conversation/UserMessageBlock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { startPendingWelcomeTurn } from '../utils/startPendingWelcomeTurn'
import { markUserMessageSent, resetUserMessageEntranceState } from '../utils/userMessageEntrance'
import { installDesktopApiMock } from './desktopApiMock'

const originalAnimate = HTMLElement.prototype.animate
const animate = vi.fn(function (this: HTMLElement) {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { effect: new KeyframeEffect(this, []), finished: promise, finish: resolve, cancel: vi.fn() }
})

beforeEach(() => {
  installDesktopApiMock({})
  useConversationStore.getState().reset()
  vi.stubGlobal('KeyframeEffect', class {
    constructor(public target: Element | null) {}
  })
  HTMLElement.prototype.animate = animate as unknown as typeof originalAnimate
})

afterEach(() => {
  cleanup()
  useThreadStore.getState().reset()
  resetUserMessageEntranceState()
  HTMLElement.prototype.animate = originalAnimate
  animate.mockClear()
  vi.unstubAllGlobals()
})

it('skips historical messages', () => {
  render(<LocaleProvider loadSettings={false}><UserMessageBlock entranceId="history" text="Hello" /></LocaleProvider>)
  expect(animate).not.toHaveBeenCalled()
})

it('respects reduced motion for a new message', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
  markUserMessageSent('new')
  render(<LocaleProvider loadSettings={false}><UserMessageBlock entranceId="new" text="Hello" /></LocaleProvider>)
  expect(animate).not.toHaveBeenCalled()
})

it.each(['running', 'finished'])('keeps a single %s entrance and the working line through Welcome confirmation', async (phase) => {
  const threadId = 'thread'
  const requestId = crypto.randomUUID()
  const workspacePath = 'workspace'
  const input = { text: 'Hello', inputParts: [{ type: 'text' as const, text: 'Hello' }] }
  const ui = useUIStore.getState()
  const response = Promise.withResolvers<{ turn: { id: string } }>()
  installDesktopApiMock({ appServer: { sendRequest: vi.fn().mockReturnValue(response.promise), sendRequestRaw: async () => ({}) } })
  ui.setPendingThreadCreation({
    requestId, createdAt: Date.now(), workspacePath, ...input, threadName: 'Hello', configuration: {}
  })
  const view = render(
    <LocaleProvider loadSettings={false}>
      <ThreadCreatingContent submission={useUIStore.getState().pendingThreadCreation} />
    </LocaleProvider>
  )
  expect(animate).toHaveBeenCalledOnce()
  const animation = animate.mock.results[0].value
  if (phase === 'finished') {
    animation.finish()
    await animation.finished
  }

  ui.resolvePendingThreadCreation(requestId, threadId)
  ui.setPendingWelcomeTurn({ ...input, threadId, clientUserMessageId: requestId })
  ui.setPendingThreadCreation(null)
  act(() => useThreadStore.setState({ activeThreadId: threadId }))
  const pending = ui.consumePendingWelcomeTurnIfMatch(threadId)!
  const start = startPendingWelcomeTurn({ threadId, pending, workspacePath, translate: key => key })
  view.rerender(<LocaleProvider loadSettings={false}><MessageStream /></LocaleProvider>)
  const line = screen.getByTestId('turn-working-line')
  if (phase === 'running') {
    expect(animation.effect.target).toBe(view.container.querySelector('[data-user-message-id]'))
    expect(animation.cancel).not.toHaveBeenCalled()
    animation.finish()
  }

  await act(async () => {
    response.resolve({ turn: { id: 'server-turn' } })
    await start
  })
  expect(screen.getByTestId('turn-working-line')).toBe(line)
  const createdAt = new Date().toISOString()
  act(() => useConversationStore.getState().onTurnStarted({
    id: 'server-turn', threadId, status: 'running', startedAt: createdAt,
    items: [{ id: 'server-user', clientUserMessageId: requestId, type: 'userMessage', status: 'completed', createdAt, payload: input }]
  }))
  expect(screen.getByTestId('turn-working-line')).toBe(line)
  expect(animate).toHaveBeenCalledOnce()
})
