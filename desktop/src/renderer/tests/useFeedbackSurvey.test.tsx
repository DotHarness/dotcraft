import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import {
  FEEDBACK_DISMISSED_COOLDOWN_MS,
  FEEDBACK_POSITIVE_COOLDOWN_MS,
  FEEDBACK_UNANSWERED_COOLDOWN_MS,
  useFeedbackSurvey,
} from '../components/conversation/useFeedbackSurvey'
import { FeedbackSurveyProvider, TurnFeedbackSurvey, feedbackFollowUpUrl } from '../components/conversation/FeedbackSurvey'
import { MessageStream } from '../components/conversation/MessageStream'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { installDesktopApiMock } from './desktopApiMock'
import type { ConversationItem, ConversationTurn } from '../types/conversation'

const THREAD_ID = 'thread-feedback'
const FIVE_MINUTES = 5 * 60 * 1000

function turn(id: string, status: ConversationTurn['status'], items: ConversationItem[] = []): ConversationTurn {
  return { id, threadId: THREAD_ID, status, startedAt: new Date().toISOString(), items }
}

function wrapUpNextStepItem(id: string): ConversationItem {
  return {
    id,
    type: 'toolCall',
    toolCallId: id,
    toolName: 'WrapUp',
    pluginNamespace: 'desktop_conversation',
    success: true,
    arguments: {
      recap: 'Summary of work.',
      ask: 'Continue with the follow-up?',
      actions: [{ label: 'Continue' }],
    },
    structuredResult: { shown: true },
  }
}

function runTurn(id: string, ending: ConversationTurn['status'] = 'completed', items: ConversationItem[] = []): void {
  act(() => useConversationStore.setState({ turnStatus: 'running', activeTurnId: id, turns: [turn(id, 'running')] }))
  act(() => useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null, turns: [turn(id, ending, items)] }))
}

function runTurns(count: number, prefix = 'turn'): void {
  for (let index = 0; index < count; index++) runTurn(`${prefix}-${index}`)
}

function setThread(overrides: Record<string, unknown> = {}): void {
  useThreadStore.setState({
    activeThreadId: THREAD_ID,
    activeThread: { id: THREAD_ID, originChannel: 'dotcraft-desktop', metadata: {}, ...overrides } as never,
  })
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  private readonly callback: IntersectionObserverCallback
  private targets = new Set<Element>()

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    FakeIntersectionObserver.instances.push(this)
  }

  observe(target: Element): void {
    this.targets.add(target)
  }

  disconnect(): void {
    this.targets.clear()
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  trigger(intersectionRatio: number, isIntersecting = intersectionRatio > 0): void {
    const entries = [...this.targets].map((target) => ({
      target,
      isIntersecting,
      intersectionRatio,
    })) as IntersectionObserverEntry[]
    this.callback(entries, this as unknown as IntersectionObserver)
  }
}

describe('useFeedbackSurvey', () => {
  let cooldownUntil: number | undefined
  let setSettings: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-27T10:00:00Z'))
    cooldownUntil = undefined
    setSettings = vi.fn(async (partial: { feedbackSurveyCooldownUntil?: number }) => {
      if (partial.feedbackSurveyCooldownUntil !== undefined) {
        cooldownUntil = partial.feedbackSurveyCooldownUntil
      }
    })
    installDesktopApiMock({
      settings: { get: async () => ({ feedbackSurveyCooldownUntil: cooldownUntil }), set: setSettings },
      appServer: {
        sendRequest: async () => ({}),
        sendRequestRaw: async () => ({}),
        onNotificationRaw: () => () => undefined,
      },
    } as never)
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null, turns: [] })
    setThread()
    FakeIntersectionObserver.instances = []
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    useThreadStore.setState({ runtimeSnapshots: new Map() })
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  })

  it('asks after three turns and five minutes when sampled, without spending cooldown before seen', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0.1 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))
    expect(setSettings).not.toHaveBeenCalled()

    const seenAt = Date.now()
    act(() => result.current.markSeen())
    expect(setSettings).toHaveBeenCalledTimes(1)
    expect(setSettings).toHaveBeenCalledWith({ feedbackSurveyCooldownUntil: seenAt + FEEDBACK_UNANSWERED_COOLDOWN_MS })

    act(() => result.current.markSeen())
    expect(setSettings).toHaveBeenCalledTimes(1)
  })

  it('stays quiet before either threshold is met', async () => {
    const early = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    runTurns(3)
    await act(async () => {})
    expect(early.result.current.state).toBeNull()
    early.unmount()

    const fewTurns = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(2)
    await act(async () => {})
    expect(fewTurns.result.current.state).toBeNull()
  })

  it('retries sampling on later turns when an earlier turn misses the sample', async () => {
    const draws = [0.9, 0.1]
    const random = vi.fn(() => draws.shift() ?? 0.9)
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await act(async () => {})
    expect(result.current.state).toBeNull()
    expect(random).toHaveBeenCalledTimes(1)

    runTurn('turn-4')
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))
    expect(random).toHaveBeenCalledTimes(2)
  })

  it('respects persisted cooldown and asks again once it expires', async () => {
    cooldownUntil = Date.now() + FEEDBACK_DISMISSED_COOLDOWN_MS
    const suppressed = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await act(async () => {})
    expect(suppressed.result.current.state).toBeNull()
    suppressed.unmount()

    vi.advanceTimersByTime(FEEDBACK_DISMISSED_COOLDOWN_MS)
    const eligible = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3, 'after-cooldown')
    await waitFor(() => expect(eligible.result.current.state).toEqual({ phase: 'ask' }))
  })

  it('extends cooldown by outcome and keeps a Good rating cooldown when thanks is dismissed', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))

    const ratedAt = Date.now()
    act(() => result.current.rate('good'))
    expect(result.current.state).toEqual({ phase: 'thanks', rating: 'good' })
    expect(setSettings).toHaveBeenLastCalledWith({
      feedbackSurveyCooldownUntil: ratedAt + FEEDBACK_POSITIVE_COOLDOWN_MS,
    })

    act(() => result.current.dismiss())
    expect(result.current.state).toBeNull()
    expect(setSettings).toHaveBeenCalledTimes(1)
  })

  it('sets a 14-day cooldown on Bad, Fine, or dismissing the question', async () => {
    const bad = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3, 'bad')
    await waitFor(() => expect(bad.result.current.state).toEqual({ phase: 'ask' }))
    const badAt = Date.now()
    act(() => bad.result.current.rate('bad'))
    expect(setSettings).toHaveBeenLastCalledWith({
      feedbackSurveyCooldownUntil: badAt + FEEDBACK_DISMISSED_COOLDOWN_MS,
    })
    bad.unmount()

    cooldownUntil = undefined
    const dismissed = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3, 'dismiss')
    await waitFor(() => expect(dismissed.result.current.state).toEqual({ phase: 'ask' }))
    const dismissedAt = Date.now()
    act(() => dismissed.result.current.dismiss())
    expect(setSettings).toHaveBeenLastCalledWith({
      feedbackSurveyCooldownUntil: dismissedAt + FEEDBACK_DISMISSED_COOLDOWN_MS,
    })
  })

  it.each([
    ['a sub-agent thread', { metadata: { spawnedFromThreadId: 'parent' } }],
    ['a channel thread', { originChannel: 'telegram' }],
  ])('does not ask in %s', async (_name, overrides) => {
    setThread(overrides)
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await act(async () => {})
    expect(result.current.state).toBeNull()
  })

  it('does not ask right after a failed turn', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(2)
    runTurn('turn-failed', 'failed')
    await act(async () => {})
    expect(result.current.state).toBeNull()
  })

  it('skips turns that end with a next-step card and asks after the following ordinary turn', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(2)
    runTurn('turn-wrapup', 'completed', [wrapUpNextStepItem('wrap-1')])
    await act(async () => {})
    expect(result.current.state).toBeNull()

    runTurn('turn-ordinary', 'completed')
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))
  })

  it('keeps an unanswered question through a running turn but drops the thanks line', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))

    act(() => useConversationStore.setState({ turnStatus: 'running', activeTurnId: 'turn-next' }))
    expect(result.current.state).toBeNull()
    act(() => useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null }))
    expect(result.current.state).toEqual({ phase: 'ask' })

    act(() => result.current.rate('good'))
    expect(result.current.state).toEqual({ phase: 'thanks', rating: 'good' })
    act(() => useConversationStore.setState({ turnStatus: 'running', activeTurnId: 'turn-later' }))
    act(() => useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null }))
    expect(result.current.state).toBeNull()
  })

  it('records the short cooldown only once the row is at least half visible in an active window', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })

    render(
      <LocaleProvider loadSettings={false}>
        <FeedbackSurveyProvider threadId={THREAD_ID} options={{ random: () => 0 }}>
          <TurnFeedbackSurvey />
        </FeedbackSurveyProvider>
      </LocaleProvider>
    )

    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await waitFor(() => expect(FakeIntersectionObserver.instances).toHaveLength(1))
    const observer = FakeIntersectionObserver.instances[0]

    act(() => observer.trigger(0.25))
    expect(setSettings).not.toHaveBeenCalled()

    act(() => observer.trigger(0.6))
    expect(setSettings).not.toHaveBeenCalled()

    const visibleAt = Date.now()
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(setSettings).toHaveBeenCalledTimes(1)
    expect(setSettings).toHaveBeenCalledWith({
      feedbackSurveyCooldownUntil: visibleAt + FEEDBACK_UNANSWERED_COOLDOWN_MS,
    })
  })

  it('waits while background work holds the response open and asks once settled', async () => {
    useThreadStore.setState({
      runtimeSnapshots: new Map([[THREAD_ID, { hasBackgroundWork: true } as never]]),
    })
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await act(async () => {})
    expect(result.current.state).toBeNull()

    act(() => {
      useThreadStore.setState({
        runtimeSnapshots: new Map([[THREAD_ID, { hasBackgroundWork: false } as never]]),
      })
    })
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))
  })

  it('hides an unanswered question after a subsequent failed or cancelled turn', async () => {
    const { result } = renderHook(() => useFeedbackSurvey(THREAD_ID, { random: () => 0 }))
    vi.advanceTimersByTime(FIVE_MINUTES)
    runTurns(3)
    await waitFor(() => expect(result.current.state).toEqual({ phase: 'ask' }))

    runTurn('turn-failed', 'failed')
    expect(result.current.state).toBeNull()

    runTurn('turn-cancelled', 'cancelled')
    expect(result.current.state).toBeNull()

    runTurn('turn-recovered', 'completed')
    expect(result.current.state).toEqual({ phase: 'ask' })
  })

  it('mounts the survey inside the latest settled turn in MessageStream', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    useConversationStore.getState().reset()
    useConversationStore.getState().setWorkspacePath('X:\\fixtures\\workspace')

    const { container } = render(
      <LocaleProvider loadSettings={false}>
        <MessageStream />
      </LocaleProvider>
    )

    vi.advanceTimersByTime(FIVE_MINUTES)
    for (let index = 0; index < 3; index++) {
      const id = `turn-stream-${index}`
      act(() => useConversationStore.setState({
        turnStatus: 'running',
        activeTurnId: id,
        turns: [{
          id,
          threadId: THREAD_ID,
          status: 'running',
          startedAt: new Date().toISOString(),
          items: [{ id: `u-${index}`, type: 'userMessage', text: `Prompt ${index}` } as ConversationItem],
        }],
      }))
      act(() => useConversationStore.setState({
        turnStatus: 'idle',
        activeTurnId: null,
        turns: [{
          id,
          threadId: THREAD_ID,
          status: 'completed',
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          items: [
            { id: `u-${index}`, type: 'userMessage', text: `Prompt ${index}` } as ConversationItem,
            { id: `a-${index}`, type: 'agentMessage', status: 'completed', phase: 'final', text: `Reply ${index}` } as ConversationItem,
          ],
        }],
      }))
    }

    await waitFor(() => {
      const latestTurn = container.querySelector('[data-turn-id="turn-stream-2"]')
      expect(latestTurn?.querySelector('[role="group"][aria-label="Rate this session"]')).not.toBeNull()
    })
  })

  it('sends good ratings to the repository and others to a prefilled issue', () => {
    expect(feedbackFollowUpUrl('good', 'win32')).toBe('https://github.com/DotHarness/dotcraft')
    const issue = new URL(feedbackFollowUpUrl('bad', 'win32'))
    expect(issue.pathname).toBe('/DotHarness/dotcraft/issues/new')
    expect(issue.searchParams.get('body')).toContain('win32')
  })
})
