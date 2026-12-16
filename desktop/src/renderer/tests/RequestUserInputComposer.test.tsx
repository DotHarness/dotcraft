import './setupPluginRuntime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopPluginHost } from '@dotcraft/plugin'
import { installDesktopApiMock } from './desktopApiMock'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConversationPanel } from '../components/layout/ConversationPanel'
import { RequestUserInputComposer } from '../components/conversation/RequestUserInputComposer'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore, type PendingUserInputRequest } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { useUIStore } from '../stores/uiStore'
import { useUserInputAutoResolutionStore } from '../stores/userInputAutoResolutionStore'
import {
  clearDesktopPluginRegistry,
  registerDesktopPluginSurface
} from '../plugins/desktopPluginRegistry'

const sendServerResponse = vi.fn()
const cancelServerRequest = vi.fn()
const snoozeUserInputAutoResolution = vi.fn()
const sendRequest = vi.fn()

function request(overrides: Partial<PendingUserInputRequest> = {}): PendingUserInputRequest {
  return {
    bridgeId: 'bridge-input',
    threadId: 'thread-1',
    requestId: 'req-1',
    turnId: 'turn-1',
    isBlocking: false,
    questions: [
      {
        id: 'provider_id_handling',
        header: 'Provider ID',
        question: 'Should users handle the provider id directly?',
        isOther: true,
        options: [
          {
            label: 'Auto-generate (Recommended)',
            description: 'DotCraft creates a stable id.'
          },
          {
            label: 'Required',
            description: 'Users must type the id explicitly.'
          }
        ]
      }
    ],
    ...overrides
  }
}

function multiQuestionRequest(): PendingUserInputRequest {
  return request({
    questions: [
      {
        id: 'first',
        header: 'First',
        question: 'First question?',
        isOther: true,
        options: [
          { label: 'A1 (Recommended)', description: 'Pick A1.' },
          { label: 'B1', description: 'Pick B1.' }
        ]
      },
      {
        id: 'second',
        header: 'Second',
        question: 'Second question?',
        isOther: true,
        options: [
          { label: 'A2 (Recommended)', description: 'Pick A2.' },
          { label: 'B2', description: 'Pick B2.' }
        ]
      },
      {
        id: 'third',
        header: 'Third',
        question: 'Third question?',
        isOther: true,
        options: [
          { label: 'A3 (Recommended)', description: 'Pick A3.' },
          { label: 'B3', description: 'Pick B3.' }
        ]
      }
    ]
  })
}

function renderWithLocale(node: JSX.Element): void {
  render(<LocaleProvider>{node}</LocaleProvider>)
}

describe('RequestUserInputComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearDesktopPluginRegistry()
    sendServerResponse.mockResolvedValue({})
    cancelServerRequest.mockResolvedValue({})
    snoozeUserInputAutoResolution.mockResolvedValue({})
    sendRequest.mockResolvedValue({})
    installDesktopApiMock({
      settings: { get: vi.fn().mockResolvedValue({ locale: 'en' }) },
      appServer: {
        sendRequest,
        sendServerResponse,
        cancelServerRequest,
        snoozeUserInputAutoResolution
      },
      file: { readFile: vi.fn().mockResolvedValue('{}') },
      shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
      workspace: { saveImageToTemp: vi.fn() },
      voice: undefined
    })

    useConversationStore.getState().reset()
    useConnectionStore.getState().reset()
    useThreadStore.getState().reset()
    useUIStore.setState({
      activeMainView: 'conversation',
      planApprovalDismissed: {}
    })
    useUserInputAutoResolutionStore.getState().replace([])
  })

  afterEach(() => {
    clearDesktopPluginRegistry()
  })

  it('reports user input as busy without misclassifying it as an approval', async () => {
    const pending = request()
    useConnectionStore.setState({ status: 'connected' })
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      activeThread: {
        id: 'thread-1',
        userId: 'local',
        workspacePath: 'X:\\fixtures\\workspace',
        displayName: 'Question thread',
        status: 'active',
        originChannel: 'dotcraft-desktop',
        metadata: {},
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        turns: []
      },
      loading: false
    })
    releaseThreadState('thread-1')
    openThreadState('thread-1')
    useConversationStore.setState({
      turnStatus: 'waitingInput',
      pendingUserInput: pending
    })
    registerDesktopPluginSurface(
      'fixture.user-input-context',
      {
        plugin: {
          id: 'fixture.user-input-context',
          version: '1.0.0',
          displayName: 'Fixture user input context'
        }
      } as DesktopPluginHost,
      'composer',
      'replace',
      ({ context }) => (
        <div
          data-testid="user-input-composer-context"
          data-busy={String(context.busy)}
          data-awaiting-approval={String(context.awaitingApproval)}
        />
      )
    )

    renderWithLocale(<ConversationPanel workspacePath="X:\\fixtures\\workspace" />)

    expect(await screen.findByTestId('user-input-composer-context')).toHaveAttribute('data-busy', 'true')
    expect(screen.getByTestId('user-input-composer-context')).toHaveAttribute('data-awaiting-approval', 'false')
  })

  it('submits the selected option after ArrowDown then Enter', async () => {
    useConversationStore.setState({ turnStatus: 'waitingInput', pendingUserInput: request() })
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          provider_id_handling: {
            answers: ['Required']
          }
        }
      })
    })
  })

  it('notifies after the server accepts the user input response', async () => {
    const onResponseAccepted = vi.fn()
    renderWithLocale(
      <RequestUserInputComposer request={request()} onResponseAccepted={onResponseAccepted} />
    )

    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          provider_id_handling: {
            answers: ['Required']
          }
        }
      })
    })
    expect(onResponseAccepted).toHaveBeenCalledTimes(1)
  })

  it('dismisses with Escape and returns empty answers', async () => {
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    fireEvent.keyDown(window, { key: 'Escape' })

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', { answers: {} })
    })
  })

  it('interrupts the turn when a blocking request is dismissed', async () => {
    const blocking = request({ isBlocking: true })
    useConversationStore.setState({
      turnStatus: 'waitingInput',
      activeTurnId: 'turn-1',
      pendingUserInput: blocking
    })
    renderWithLocale(<RequestUserInputComposer request={blocking} />)

    fireEvent.keyDown(window, { key: 'Escape' })

    await waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith('turn/interrupt', {
        threadId: 'thread-1',
        turnId: 'turn-1'
      })
      expect(cancelServerRequest).toHaveBeenCalledWith('bridge-input')
    })
    expect(sendServerResponse).not.toHaveBeenCalled()
  })

  it('submits Other as a user note', async () => {
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    fireEvent.click(screen.getByRole('button', { name: '3. No, and tell DotCraft what to do differently' }))
    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Use a fixed template'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          provider_id_handling: {
            answers: ['user_note: Use a fixed template']
          }
        }
      })
    })
  })

  it('preserves selected options and Other text when moving between questions', async () => {
    renderWithLocale(<RequestUserInputComposer request={multiQuestionRequest()} />)

    fireEvent.click(screen.getByRole('button', { name: '3. No, and tell DotCraft what to do differently' }))
    const firstInput = screen.getByRole('textbox')
    firstInput.textContent = '写代码'
    fireEvent.input(firstInput)
    firstInput.blur()

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: '2. B2' }))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })

    expect(screen.getByRole('textbox').textContent).toBe('写代码')

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.keyDown(window, { key: 'Enter' })

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          first: { answers: ['user_note: 写代码'] },
          second: { answers: ['B2'] },
          third: { answers: ['A3 (Recommended)'] }
        }
      })
    })
  })

  describe('answering with an option', () => {
    const option = (name: string) => screen.getByRole('button', { name })
    const settle = () => act(() => { vi.advanceTimersByTime(1_000) })

    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('submits a non-default option from a single click', () => {
      renderWithLocale(<RequestUserInputComposer request={request()} />)

      fireEvent.click(option('2. Required'), { detail: 1 })
      expect(sendServerResponse).not.toHaveBeenCalled()
      settle()

      expect(sendServerResponse).toHaveBeenCalledTimes(1)
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: { provider_id_handling: { answers: ['Required'] } }
      })
    })

    it('advances one question per click, Enter, or number key', () => {
      renderWithLocale(<RequestUserInputComposer request={multiQuestionRequest()} />)

      option('2. B1').focus()
      fireEvent.click(option('2. B1'), { detail: 1 })
      fireEvent.keyDown(option('2. B1'), { key: 'Enter' })
      settle()

      option('1. A2 (Recommended)').focus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
      settle()
      expect(sendServerResponse).not.toHaveBeenCalled()

      fireEvent.keyDown(document.activeElement!, { key: '2' })
      settle()
      expect(sendServerResponse).toHaveBeenCalledTimes(1)
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          first: { answers: ['B1'] },
          second: { answers: ['B2'] },
          third: { answers: ['B3'] }
        }
      })
    })

    it('does not answer a blocking request that is dismissed during the highlight', () => {
      renderWithLocale(<RequestUserInputComposer request={request({ isBlocking: true })} />)

      fireEvent.click(option('2. Required'), { detail: 1 })
      fireEvent.keyDown(window, { key: 'Escape' })
      settle()

      expect(sendServerResponse).not.toHaveBeenCalled()
    })
  })

  it('leaves Enter on the dismiss button to the button instead of submitting', () => {
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    const notPrevented = fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss' }), { key: 'Enter' })

    expect(notPrevented).toBe(true)
    expect(sendServerResponse).not.toHaveBeenCalled()
  })

  it('lets Enter on the microphone button stay on the button without submitting', () => {
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    const micButton = screen.getByRole('button', { name: 'Click to dictate or hold' })
    micButton.focus()
    fireEvent.keyDown(micButton, { key: 'Enter' })

    expect(sendServerResponse).not.toHaveBeenCalled()
  })

  it('selects Other when dictation writes an answer so submit sends the dictated text', async () => {
    renderWithLocale(<RequestUserInputComposer request={request()} />)

    const micButton = screen.getByRole('button', { name: 'Click to dictate or hold' })
    fireEvent.click(micButton)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Spoken answer'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => {
      expect(sendServerResponse).toHaveBeenCalledWith('bridge-input', {
        answers: {
          provider_id_handling: {
            answers: ['user_note: Spoken answer']
          }
        }
      })
    })
  })

})
