import './setupPluginRuntime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { PlanApprovalComposer } from '../components/conversation/PlanApprovalComposer'
import { TurnStatusSeat } from '../components/conversation/TurnStatusSeat'
import { applyThreadRestoration } from '../stores/applyThreadRestoration'
import { useConnectionStore } from '../stores/connectionStore'
import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import * as composerDraftBridge from '../voice/composerDraftBridge'
import { useVoiceStore } from '../voice/voiceStore'
import { AsyncQuestionDock } from '../components/conversation/AsyncQuestionDock'
import { asyncQuestionId, asyncQuestionStoreKey } from '../utils/asyncQuestions'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { applyThreadNotification } from '../stores/threadNotifications'
import { installDesktopApiMock } from './desktopApiMock'
import type { ThreadPlan } from '../types/thread'
import { coreToolFields } from './testToolPresentation'
import { makeRestoreResult } from './threadRestorationFixtures'

const appServerSendRequest = vi.fn()
const pendingPlan: ThreadPlan = {
  title: 'Plan', content: 'Ship it', overview: '',
  todos: [{ id: 'todo-1', content: 'Ship it', status: 'pending' }]
}

function restoreTodoTurn(plan: ThreadPlan, items: Record<string, unknown>[], turnId = 'turn-restored') {
  const date = '2026-11-18T00:00:00Z'
  const turn = {
    id: turnId, threadId: 'thread-1', status: 'running' as const, startedAt: date,
    itemsView: 'summary', itemCount: items.length + 1, items
  }
  applyThreadRestoration(makeRestoreResult({
    id: turn.threadId, workspacePath: '/fixture', userId: 'local', metadata: {},
    displayName: 'Thread', status: 'active', originChannel: 'dotcraft-desktop',
    createdAt: date, lastActiveAt: date, configuration: { mode: 'agent' },
    runtime: { running: true, waitingOnApproval: false, waitingOnPlanConfirmation: false },
    turns: [turn], plan
  }))
  return turn
}

function LatestTurnStatus(): JSX.Element | null {
  const turn = useConversationStore((state) => state.turns.at(-1))
  return turn ? <TurnStatusSeat turn={turn} leadingTurns={[]} running={turn.status === 'running'} /> : null
}

function renderWithLocale(node: JSX.Element): void {
  render(<LocaleProvider>{node}<LatestTurnStatus /></LocaleProvider>)
}

function notifyMode(mode: 'agent' | 'plan'): void {
  applyThreadNotification({ method: 'thread/settings/updated', params: { threadId: 'thread-1', mode } }, {
    locale: 'en', foreground: true,
    updateWarmThread() {}, updateWarmThreadMode() {}, releaseWarmThread() {},
    reloadThreadList: async () => {}
  })
}

function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (error: Error) => void
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('PlanApprovalComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    releaseThreadState('thread-1')
    releaseThreadState('thread-2')
    useConnectionStore.getState().reset()
    useThreadStore.getState().reset()
    openThreadState('thread-1')
    useUIStore.setState({ planApprovalDismissed: {} })
    useConversationStore.setState({ threadMode: 'plan', turnStatus: 'idle', plan: pendingPlan })
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      threadList: [{
        id: 'thread-1', displayName: 'Thread', status: 'active', originChannel: 'dotcraft',
        createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString()
      }]
    })
    appServerSendRequest.mockReset().mockImplementation((method: string) => {
      if (method === 'turn/start') return Promise.resolve({ turn: { id: 'turn-server-1' } })
      return Promise.resolve({})
    })
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      appServer: { sendRequest: appServerSendRequest },
      file: { readFile: vi.fn().mockResolvedValue('{}') },
      shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
      workspace: { saveImageToTemp: vi.fn() },
      voice: undefined
    })
  })

  it('shows approved tasks before confirmation and after restoring without a cached turn', async () => {
    const response = deferred()
    appServerSendRequest.mockReturnValueOnce(response.promise)
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )

    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))

    expect(appServerSendRequest).toHaveBeenCalledExactlyOnceWith('turn/start', expect.objectContaining({
      threadId: 'thread-1', mode: 'agent', input: [{ type: 'text', text: 'Implement the plan.' }]
    }))
    expect(useConversationStore.getState().threadMode).toBe('plan')
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)
    expect(screen.getByRole('region', { name: 'To-dos, 0 of 1 done' })).toBeInTheDocument()

    const clientUserMessageId = appServerSendRequest.mock.calls[0][1].clientUserMessageId
    const acceptedInput = {
      id: 'message-server-1', type: 'userMessage',
      payload: { text: 'Implement the plan.', clientUserMessageId }
    }
    act(() => useConversationStore.getState().onTurnStarted({
      id: 'turn-server-1', threadId: 'thread-1', status: 'running', items: [acceptedInput]
    }))
    expect(screen.getByRole('region', { name: 'To-dos, 0 of 1 done' })).toBeInTheDocument()

    await act(async () => {
      notifyMode('agent')
      response.resolve({ turn: { id: 'turn-server-1' } })
    })

    expect(useConversationStore.getState().threadMode).toBe('agent')
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).toBe(true)
    expect(useConversationStore.getState().turns).toEqual([
      expect.objectContaining({
        id: 'turn-server-1',
        items: [expect.objectContaining({ type: 'userMessage', text: 'Implement the plan.' })]
      })
    ])

    act(() => {
      releaseThreadState('thread-1')
      openThreadState('thread-1')
      restoreTodoTurn(pendingPlan, [acceptedInput], 'turn-server-1')
    })
    expect(screen.getByRole('region', { name: 'To-dos, 0 of 1 done' })).toBeInTheDocument()
  })

  it('rolls back the execution checklist after rejected admission and allows retry', async () => {
    const response = deferred()
    appServerSendRequest.mockReturnValueOnce(response.promise)
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )
    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))
    expect(screen.getByRole('region', { name: 'To-dos, 0 of 1 done' })).toBeInTheDocument()

    await act(async () => { response.reject(new Error('turn rejected')) })
    expect(screen.queryByRole('region', { name: /To-dos/ })).not.toBeInTheDocument()
    expect(useConversationStore.getState().turns).toEqual([])
    expect(useConversationStore.getState().threadMode).toBe('plan')
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))
    await waitFor(() => expect(useUIStore.getState().planApprovalDismissed['turn-1']).toBe(true))
    expect(appServerSendRequest.mock.calls.map(([method]) => method)).toEqual(['turn/start', 'turn/start'])
  })

  it('restores a completed checklist on its running turn but not on an ordinary follow-up', () => {
    const turn = restoreTodoTurn({
      title: '', overview: '', content: '',
      todos: [{ id: 'todo-1', content: 'Ship it', status: 'completed' }]
    }, [
      {
        id: 'todo-write', type: 'toolCall',
        payload: { callId: 'todo-call', toolName: 'TodoWrite', ...coreToolFields('TodoWrite') }
      },
      {
        id: 'todo-result', type: 'toolResult',
        payload: { callId: 'todo-call', success: true, result: 'Plan updated' }
      }
    ])
    renderWithLocale(<></>)
    expect(screen.getByRole('region', { name: 'To-dos, 1 of 1 done' })).toBeInTheDocument()

    const conversation = useConversationStore.getState()
    act(() => conversation.onTurnCompleted({ ...turn, status: 'completed' }))
    expect(screen.queryByRole('region', { name: /To-dos/ })).not.toBeInTheDocument()

    act(() => conversation.onTurnStarted({ id: 'turn-follow-up', threadId: turn.threadId, status: 'running', items: [] }))
    expect(screen.queryByRole('region', { name: /To-dos/ })).not.toBeInTheDocument()
  })

  it('does not submit a stale plan after the selected thread changes', () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )
    act(() => useThreadStore.getState().setActiveThreadId('thread-2'))
    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))
    expect(appServerSendRequest).not.toHaveBeenCalled()
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)
  })

  it('does not modify the next selected conversation when an accepted request completes', async () => {
    const response = deferred()
    appServerSendRequest.mockReturnValueOnce(response.promise)
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="/fixture" turnId="turn-1" />
    )
    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))
    act(() => {
      openThreadState('thread-2')
      useThreadStore.getState().setActiveThreadId('thread-2')
      useConversationStore.setState({ threadMode: 'plan', turnStatus: 'idle' })
    })
    await act(async () => { response.resolve({ turn: { id: 'turn-server-1' } }) })

    expect(useConversationStore.getState().turns).toEqual([])
    expect(useConversationStore.getState().threadMode).toBe('plan')
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)
    expect(getThreadConversation('thread-1')?.getState().turns[0]?.id).toBe('turn-server-1')
    expect(getThreadConversation('thread-1')?.getState().threadMode).toBe('agent')
  })

  it('switches the thread mode to agent immediately when turn/start accepts the plan without waiting for push notification', async () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )
    fireEvent.click(screen.getByRole('button', { name: /Yes, implement this plan/ }))

    await waitFor(() => expect(useUIStore.getState().planApprovalDismissed['turn-1']).toBe(true))
    expect(useConversationStore.getState().threadMode).toBe('agent')
  })

  it('exits plan mode and dismisses the prompt when dismissed via button or Escape', async () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    await waitFor(() => expect(useUIStore.getState().planApprovalDismissed['turn-1']).toBe(true))
    expect(appServerSendRequest).toHaveBeenCalledExactlyOnceWith('thread/mode/set', {
      threadId: 'thread-1', mode: 'agent'
    })
    expect(useConversationStore.getState().threadMode).toBe('agent')
  })

  it('keeps the plan prompt open when dismissing is superseded by plan mode', async () => {
    const response = deferred()
    appServerSendRequest.mockReturnValueOnce(response.promise)
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    await act(async () => {
      notifyMode('plan')
      response.resolve({})
    })

    expect(useConversationStore.getState().threadMode).toBe('plan')
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)
  })

  it('keeps plan mode when submitting an adjustment', async () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-2" />
    )
    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Please split this into two milestones.'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(useUIStore.getState().planApprovalDismissed['turn-2']).toBe(true))
    expect(appServerSendRequest).toHaveBeenCalledExactlyOnceWith('turn/start', expect.objectContaining({
      threadId: 'thread-1', input: [{ type: 'text', text: 'Please split this into two milestones.' }]
    }))
    expect(appServerSendRequest.mock.calls[0][1]).not.toHaveProperty('mode')
    expect(useConversationStore.getState().threadMode).toBe('plan')
  })

  it('restores an adjustment after rejected admission without dismissing the plan', async () => {
    appServerSendRequest.mockRejectedValueOnce(new Error('turn rejected'))
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="/fixture" turnId="turn-2" />
    )
    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Keep this adjustment.'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(textbox.textContent).toBe('Keep this adjustment.'))
    expect(useUIStore.getState().planApprovalDismissed['turn-2']).not.toBe(true)
    expect(useConversationStore.getState().turns).toEqual([])
  })

  it('uses the latest thread and turn after rerender when accepting via keyboard', async () => {
    const { rerender } = render(
      <LocaleProvider>
        <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
      </LocaleProvider>
    )
    act(() => useThreadStore.getState().setActiveThreadId('thread-2'))
    rerender(
      <LocaleProvider>
        <PlanApprovalComposer threadId="thread-2" workspacePath="F:\\another-workspace" turnId="turn-2" />
      </LocaleProvider>
    )
    fireEvent.keyDown(window, { key: '1' })

    await waitFor(() => expect(useUIStore.getState().planApprovalDismissed['turn-2']).toBe(true))
    expect(appServerSendRequest).toHaveBeenCalledExactlyOnceWith('turn/start', expect.objectContaining({
      threadId: 'thread-2', mode: 'agent'
    }))
    expect(useUIStore.getState().planApprovalDismissed['turn-1']).not.toBe(true)
  })

  it('leaves Enter on the dismiss button to the button instead of approving the plan', () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" turnId="turn-1" />
    )

    const notPrevented = fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss' }), { key: 'Enter' })

    expect(notPrevented).toBe(true)
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('does not approve the plan when pressing Enter on the microphone button', () => {
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="/fixture" turnId="turn-2" />
    )

    const micButton = screen.getByRole('button', { name: 'Click to dictate or hold' })
    micButton.focus()
    fireEvent.keyDown(micButton, { key: 'Enter' })

    expect(appServerSendRequest).not.toHaveBeenCalled()
    expect(useUIStore.getState().planApprovalDismissed['turn-2']).not.toBe(true)
  })

  it('blocks plan approval only while its own adjustment dictation is queued or transcribing', () => {
    const registerSpy = vi.spyOn(composerDraftBridge, 'registerComposerVoiceTarget')
    renderWithLocale(
      <PlanApprovalComposer threadId="thread-1" workspacePath="/fixture" turnId="turn-2" />
    )
    const ownOrigin = registerSpy.mock.calls.at(-1)?.[0]
    expect(ownOrigin).toBeTruthy()
    registerSpy.mockRestore()

    const prevSnapshot = useVoiceStore.getState().snapshot
    act(() => {
      useVoiceStore.setState({
        recording: null,
        finalizing: null,
        snapshot: {
          ...prevSnapshot,
          sessions: [{
            sessionId: 'voice-other',
            threadId: 'answer-other-composer',
            intent: 'insert',
            phase: 'transcribing',
            durationMs: 900
          }]
        }
      })
    })

    try {
      expect(screen.getByRole('button', { name: 'Submit' })).not.toBeDisabled()

      act(() => {
        useVoiceStore.setState({
          recording: null,
          finalizing: null,
          snapshot: {
            ...prevSnapshot,
            sessions: [{
              sessionId: 'voice-1',
              threadId: ownOrigin!,
              intent: 'insert',
              phase: 'transcribing',
              durationMs: 1200
            }]
          }
        })
      })

      expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
      fireEvent.keyDown(window, { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
      expect(appServerSendRequest).not.toHaveBeenCalled()
      expect(useUIStore.getState().planApprovalDismissed['turn-2']).not.toBe(true)
    } finally {
      act(() => useVoiceStore.setState({ snapshot: prevSnapshot }))
    }
  })

  it('ignores shortcuts and Enter fired inside a side-chat async question card', () => {
    const sideDraftChange = vi.fn()
    const qId = asyncQuestionId('turn_side', 'item_001', 0)
    const qKey = asyncQuestionStoreKey('side_thread', qId)
    renderWithLocale(
      <>
        <PlanApprovalComposer threadId="thread-1" workspacePath="/fixture" turnId="turn-2" />
        <div data-side-chat="side-1">
          <AsyncQuestionDock
            questions={[{ key: qKey, id: qId, itemId: 'item_001', index: 0, title: 'Check side logs?', options: ['Yes', 'No'] }]}
            drafts={{}}
            onDraftChange={sideDraftChange}
            onSkip={() => {}}
            onSubmit={() => {}}
          />
        </div>
      </>
    )

    const sideOption = screen.getByRole('button', { name: '1. Yes' })
    sideOption.focus()
    fireEvent.keyDown(sideOption, { key: '1' })
    fireEvent.keyDown(sideOption, { key: 'Enter' })

    expect(sideDraftChange).toHaveBeenCalledWith(qKey, { selectedOption: 'Yes', text: '' })
    expect(appServerSendRequest).not.toHaveBeenCalled()
    expect(useUIStore.getState().planApprovalDismissed['turn-2']).not.toBe(true)
  })
})
