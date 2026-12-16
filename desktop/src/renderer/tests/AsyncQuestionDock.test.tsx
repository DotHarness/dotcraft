import './setupPluginRuntime'
import { useState, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { installDesktopApiMock } from './desktopApiMock'
import { AsyncQuestionDock } from '../components/conversation/AsyncQuestionDock'
import { InputComposer } from '../components/conversation/InputComposer'
import { useAsyncQuestionStore, type AsyncQuestionDraft } from '../stores/asyncQuestionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import {
  asyncQuestionId,
  asyncQuestionStoreKey,
  formatAsyncQuestionReply,
  type AsyncQuestion
} from '../utils/asyncQuestions'
import * as composerDraftBridge from '../voice/composerDraftBridge'
import { useVoiceStore } from '../voice/voiceStore'

const appServerSendRequest = vi.fn()

function renderWithLocale(ui: ReactNode) {
  return render(<LocaleProvider loadSettings={false}>{ui}</LocaleProvider>)
}

function makeQuestion(index: number, title: string, options: string[] = []): AsyncQuestion {
  const id = asyncQuestionId('turn_1', 'item_003', index)
  return {
    key: asyncQuestionStoreKey('thread_1', id),
    id,
    itemId: 'item_003',
    index,
    title,
    options
  }
}

function ControlledDock({
  questions,
  onSubmit
}: {
  questions: AsyncQuestion[]
  onSubmit: ReturnType<typeof vi.fn>
}) {
  const [drafts, setDrafts] = useState<Record<string, AsyncQuestionDraft>>({})
  return (
    <AsyncQuestionDock
      questions={questions}
      drafts={drafts}
      onDraftChange={(key, draft) => setDrafts((current) => ({ ...current, [key]: draft }))}
      onSkip={() => {}}
      onSubmit={onSubmit}
    />
  )
}

describe('AsyncQuestionDock', () => {
  beforeEach(() => {
    appServerSendRequest.mockReset().mockResolvedValue({})
    useAsyncQuestionStore.setState({ drafts: {}, skipped: {}, submitted: {}, submitting: {} })
    useConversationStore.setState({
      turns: [],
      turnStatus: 'idle',
      activeTurnId: null,
      queuedInputs: [],
      threadMode: 'agent',
      pendingMessage: null,
      interruptingTurnId: null,
      maintenanceKind: null
    })
    useThreadStore.setState({ activeThreadId: 'thread_1', activeThread: null })
    useUIStore.setState({ composerPrefill: null })
    installDesktopApiMock({
      appServer: {
        sendRequest: appServerSendRequest,
        hasDesktopThreadTools: vi.fn().mockResolvedValue(false)
      },
      file: { readFile: vi.fn().mockResolvedValue('{}') },
      shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
      workspace: { saveImageToTemp: vi.fn() },
      settings: { get: vi.fn().mockResolvedValue({}) },
      voice: undefined
    })
  })

  it('keeps preset selection after custom input and lets typed text match a preset without clearing', () => {
    const onSubmit = vi.fn()
    const q = makeQuestion(0, 'Stop Play Mode?', ['Yes', 'Later'])
    renderWithLocale(<ControlledDock questions={[q]} onSubmit={onSubmit} />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Custom reply'
    fireEvent.input(textbox)

    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }))
    expect(textbox.textContent).toBe('')
    expect(screen.getByRole('button', { name: '1. Yes' })).toHaveAttribute('aria-pressed', 'true')

    textbox.textContent = 'Yes'
    fireEvent.input(textbox)
    expect(textbox.textContent).toBe('Yes')
    expect(screen.getByRole('button', { name: '1. Yes' })).toHaveAttribute('aria-pressed', 'false')

    textbox.textContent = 'Yes, after outline'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(onSubmit).toHaveBeenCalledWith(
      [{ questionItemId: q.id, question: 'Stop Play Mode?', answer: 'Yes, after outline' }],
      [q.key]
    )
  })

  describe('answering with an option', () => {
    const q1 = makeQuestion(0, 'First question?', ['A', 'B'])
    const q2 = makeQuestion(1, 'Second question?', ['C', 'D'])
    const option = (name: string) => screen.getByRole('button', { name })
    const settle = () => act(() => { vi.advanceTimersByTime(1_000) })

    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('sends once from a single click, ignoring repeats', () => {
      const onSubmit = vi.fn()
      renderWithLocale(<ControlledDock questions={[q1]} onSubmit={onSubmit} />)

      fireEvent.click(option('1. A'), { detail: 1 })
      expect(option('1. A')).toHaveAttribute('aria-pressed', 'true')
      expect(onSubmit).not.toHaveBeenCalled()
      fireEvent.click(option('2. B'), { detail: 1 })
      settle()

      expect(onSubmit).toHaveBeenCalledTimes(1)
      expect(onSubmit).toHaveBeenCalledWith(
        [{ questionItemId: q1.id, question: 'First question?', answer: 'A' }],
        [q1.key]
      )
    })

    it('advances by click and number key, then sends every answer together', () => {
      const onSubmit = vi.fn()
      renderWithLocale(<ControlledDock questions={[q1, q2]} onSubmit={onSubmit} />)

      option('1. A').focus()
      fireEvent.click(option('1. A'), { detail: 1 })
      settle()
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.click(option('1. C'), { detail: 2 })
      settle()
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.keyDown(document.activeElement!, { key: '2' })
      settle()
      expect(onSubmit).toHaveBeenCalledTimes(1)
      expect(onSubmit.mock.calls[0]?.[0]).toEqual([
        { questionItemId: q1.id, question: 'First question?', answer: 'A' },
        { questionItemId: q2.id, question: 'Second question?', answer: 'D' }
      ])
    })

    it('only moves the selection with arrow keys and sends it with Enter', () => {
      const onSubmit = vi.fn()
      renderWithLocale(<ControlledDock questions={[q1]} onSubmit={onSubmit} />)

      option('1. A').focus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      settle()
      expect(option('2. B')).toHaveAttribute('aria-pressed', 'true')
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
      settle()
      expect(onSubmit.mock.calls[0]?.[0]).toEqual([
        { questionItemId: q1.id, question: 'First question?', answer: 'B' }
      ])
    })

    it.each([
      ['paging', () => fireEvent.click(screen.getByRole('button', { name: 'Previous question' }))],
      ['skipping', () => fireEvent.click(screen.getByRole('button', { name: 'Skip' }))],
      ['moving to the free-form answer', () => fireEvent.focus(screen.getByRole('textbox'))],
      ['unmounting', null]
    ])('cancels a pending choice when %s', (_name, interrupt) => {
      const onSubmit = vi.fn()
      const view = renderWithLocale(<ControlledDock questions={[q1, q2]} onSubmit={onSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: 'Next question' }))

      fireEvent.click(option('1. C'), { detail: 1 })
      if (interrupt) interrupt()
      else view.unmount()
      settle()

      expect(onSubmit).not.toHaveBeenCalled()
    })
  })

  it('discards Q1 dictation when paging to Q2 so a late transcript never lands in Q2', async () => {
    const discardOrigin = vi.spyOn(useVoiceStore.getState(), 'discardOrigin').mockResolvedValue(undefined)
    const onSubmit = vi.fn()
    const q1 = makeQuestion(0, 'First question?', ['A'])
    const q2 = makeQuestion(1, 'Second question?', ['B'])
    renderWithLocale(<ControlledDock questions={[q1, q2]} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('button', { name: 'Next question' }))
    expect(discardOrigin).toHaveBeenCalled()
    const q1Origin = discardOrigin.mock.calls[0]?.[0]
    expect(q1Origin).toBeTruthy()

    await act(async () => {
      await composerDraftBridge.appendVoiceTranscript(q1Origin!, 'Dictated for Q1', true)
    })

    expect(screen.getByRole('textbox').textContent).toBe('')
    expect(onSubmit).not.toHaveBeenCalled()
    discardOrigin.mockRestore()
  })

  it('renders the async question card in a side chat and submits through submitOverride', async () => {
    const submitOverride = vi.fn().mockResolvedValue(undefined)
    const sideTurn = {
      id: 'turn_side_1',
      threadId: 'side_thread_1',
      status: 'running' as const,
      startedAt: '2026-11-29T10:00:00Z',
      items: [{
        id: 'item_002',
        type: 'agentMessage' as const,
        status: 'completed' as const,
        deliveryMode: 'async' as const,
        text: 'Check logs?\n- Yes',
        questions: [{ title: 'Check logs?', options: ['Yes'] }],
        createdAt: '2026-11-29T10:00:01Z'
      }]
    }

    renderWithLocale(
      <InputComposer
        threadId="side_thread_1"
        workspacePath="/workspace"
        variant="sideChat"
        submitOverride={submitOverride}
        runtime={{ turns: [sideTurn], running: true, interrupting: false, onStop: () => {} }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(submitOverride).toHaveBeenCalledTimes(1))
    const expectedText = formatAsyncQuestionReply([{
      questionItemId: asyncQuestionId('turn_side_1', 'item_002', 0),
      question: 'Check logs?',
      answer: 'Yes'
    }])
    expect(submitOverride).toHaveBeenCalledWith(expect.objectContaining({ text: expectedText }))
  })

  it('reopens the question card when its queued steer reply is removed', async () => {
    const qId = asyncQuestionId('turn_1', 'item_003', 0)
    const qKey = asyncQuestionStoreKey('thread_1', qId)
    const replyText = formatAsyncQuestionReply([{
      questionItemId: qId,
      question: 'Stop Play Mode?',
      answer: 'Yes'
    }])
    useAsyncQuestionStore.getState().markSubmitted([qKey])
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn_1',
      turns: [{
        id: 'turn_1',
        threadId: 'thread_1',
        status: 'running',
        startedAt: '2026-11-29T10:00:00Z',
        items: [{
          id: 'item_003',
          type: 'agentMessage',
          status: 'completed',
          deliveryMode: 'async',
          text: 'Stop Play Mode?\n- Yes',
          questions: [{ title: 'Stop Play Mode?', options: ['Yes'] }],
          createdAt: '2026-11-29T10:00:01Z'
        }]
      }],
      queuedInputs: [{
        id: 'queued_1',
        status: 'guidancePending',
        displayText: replyText,
        createdAt: '2026-11-29T10:00:02Z'
      }]
    })
    appServerSendRequest.mockResolvedValueOnce({ queuedInputs: [] })

    renderWithLocale(<InputComposer threadId="thread_1" workspacePath="/workspace" />)
    expect(screen.queryByText('Stop Play Mode?')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByText('Stop Play Mode?')).toBeInTheDocument())
  })

  it('disables Send and Skip only while this card dictation is processing', () => {
    const registerSpy = vi.spyOn(composerDraftBridge, 'registerComposerVoiceTarget')
    const onSubmit = vi.fn()
    const q = makeQuestion(0, 'Stop Play Mode?', ['Yes', 'Later'])
    renderWithLocale(<ControlledDock questions={[q]} onSubmit={onSubmit} />)
    const ownOrigin = registerSpy.mock.calls.at(-1)?.[0]
    expect(ownOrigin).toBeTruthy()
    registerSpy.mockRestore()

    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }))
    const prevSnapshot = useVoiceStore.getState().snapshot
    act(() => {
      useVoiceStore.setState({
        recording: null,
        finalizing: null,
        snapshot: {
          ...prevSnapshot,
          sessions: [{
            sessionId: 'voice-side',
            threadId: 'answer-side-chat',
            intent: 'insert',
            phase: 'queued',
            durationMs: 900
          }]
        }
      })
    })

    try {
      expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled()
      expect(screen.getByRole('button', { name: 'Skip' })).not.toBeDisabled()

      act(() => {
        useVoiceStore.setState({
          recording: null,
          finalizing: null,
          snapshot: {
            ...prevSnapshot,
            sessions: [{
              sessionId: 'voice-2',
              threadId: ownOrigin!,
              intent: 'insert',
              phase: 'queued',
              durationMs: 900
            }]
          }
        })
      })

      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Skip' })).toBeDisabled()
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
      expect(onSubmit).not.toHaveBeenCalled()
    } finally {
      act(() => useVoiceStore.setState({ snapshot: prevSnapshot }))
    }
  })
})
