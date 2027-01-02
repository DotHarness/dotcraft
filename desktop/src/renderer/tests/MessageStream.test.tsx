import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { MessageStream } from '../components/conversation/MessageStream'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useThreadTasksStore } from '../stores/threadTasksStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useOwnedChannelStore } from '../stores/ownedChannelStore'
import { useProvidersStore } from '../stores/providersStore'
import { wireTurnToConversationTurn, type ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const appServerSendRequest = vi.fn()

function renderWithLocale(node: JSX.Element): ReturnType<typeof render> {
  return render(<LocaleProvider>{node}</LocaleProvider>)
}

describe('MessageStream', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    appServerSendRequest.mockResolvedValue({})
    useConversationStore.getState().reset()
    useThreadStore.getState().reset()
    useThreadTasksStore.setState({ byThread: {} })
    useConversationStore.getState().setWorkspacePath('X:\\fixtures\\workspace')
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      activeThread: {
        id: 'thread-1',
        displayName: 'Test thread',
        status: 'active',
        originChannel: 'dotcraft-desktop',
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        workspacePath: 'X:\\fixtures\\workspace',
        userId: 'local',
        metadata: {},
        turns: []
      }
    })
    installDesktopApiMock({
        settings: {
          get: async () => ({ locale: 'en' })
        },
        appServer: {
          sendRequest: appServerSendRequest,
          sendRequestRaw: async () => ({}),
          onNotificationRaw: () => () => undefined
        },
        workspace: { readImageAsDataUrl: vi.fn().mockResolvedValue({ dataUrl: '' }) }
      })
  })

  afterEach(() => {
    vi.useRealTimers()
    act(() => useProvidersStore.setState({ providers: [] }))
  })

  it('renders a web URL in a user message as a browser link', () => {
    useConversationStore.setState({
      turns: [{
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'completed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        items: [{
          id: 'u1',
          type: 'userMessage',
          status: 'completed',
          text: 'See https://example.com/docs.',
          createdAt: new Date().toISOString()
        }]
      }],
      turnStatus: 'idle',
      activeTurnId: null
    })

    renderWithLocale(<MessageStream />)

    const link = screen.getByRole('link', { name: 'https://example.com/docs' })
    expect(link).toHaveAttribute('href', 'https://example.com/docs')
    expect(link).toHaveAttribute('data-inline-reference-kind', 'browser')
  })

  it('renders one handoff with focusable provider details in both live and hydrated history', () => {
    const createdAt = '2026-01-01T00:00:00Z'
    const threadId = 'thread-1'
    const rawTurn = {
      id: 'turn-1', threadId, status: 'running', createdAt,
      items: [{ id: 'message', type: 'userMessage', status: 'completed', createdAt, payload: { text: 'Continue' } }]
    }
    const item = {
      id: 'handoff', type: 'systemNotice', status: 'completed', createdAt,
      payload: {
        kind: 'contextHandoff',
        from: { providerId: 'claude', model: 'opus' },
        to: { providerId: 'claude', model: 'sonnet' }
      }
    }
    useProvidersStore.setState({
      providers: [{ id: 'claude', displayName: 'Anthropic', protocol: 'anthropic-messages', authMethod: 'apiKey' }]
    })
    useConversationStore.setState({
      turns: [wireTurnToConversationTurn(rawTurn)],
      turnStatus: 'running',
      activeTurnId: rawTurn.id
    })
    renderWithLocale(<MessageStream />)
    expect(screen.queryByRole('group', { name: 'opus', exact: true })).not.toBeInTheDocument()

    act(() => {
      const event = { threadId, turnId: rawTurn.id, item }
      useConversationStore.getState().onItemCompleted(event)
      useConversationStore.getState().onItemCompleted(event)
    })
    fireEvent.focus(screen.getByRole('group', { name: 'sonnet', exact: true }))
    expect(screen.getByRole('tooltip', { name: 'Anthropic' })).toBeInTheDocument()

    act(() => useConversationStore.setState({
      turns: [wireTurnToConversationTurn({
        ...rawTurn, status: 'completed', items: [...rawTurn.items, item]
      })],
      turnStatus: 'idle',
      activeTurnId: null
    }))
    expect(screen.getByRole('group', { name: 'opus', exact: true })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'sonnet', exact: true })).toBeInTheDocument()
  })

  it('keeps a handoff visible when a later task wake continues the response', () => {
    const turn = { threadId: 'thread-1', status: 'completed' as const, startedAt: '2026-01-01T00:00:00Z' }
    useConversationStore.getState().setTurns([
      {
        ...turn, id: 'switched', items: [{
          id: 'handoff', type: 'systemNotice', status: 'completed',
          systemNotice: {
            kind: 'contextHandoff',
            contextHandoff: {
              from: { providerId: 'claude', model: 'opus' },
              to: { providerId: 'claude', model: 'sonnet' }
            }
          }
        }]
      },
      {
        ...turn, id: 'woken', items: [
          { id: 'wake', type: 'userMessage', status: 'completed', deliveryMode: 'queued',
            triggerKind: 'terminal', triggerStatus: 'completed', triggerRefId: 'job', text: 'Background command finished' },
          { id: 'reply', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Done' }
        ]
      }
    ])

    renderWithLocale(<MessageStream />)

    expect(screen.getByRole('group', { name: 'sonnet', exact: true })).toBeInTheDocument()
  })

  it('reads a chat-presented thread from channel replies and ignores silent turns and plain text', () => {
    useOwnedThreadsStore.getState().setRecords([{
      pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor', threadId: 'thread-1',
      workspacePath: 'X:\\fixtures\\workspace', fingerprint: '', presentation: 'chat'
    }])
    useOwnedChannelStore.getState().setSnapshots([{
      threadId: 'thread-1',
      unreadCount: 0,
      messages: [
        { id: 'ch-1', threadId: 'thread-1', turnId: 'turn-1', callId: 'c1', text: 'Two things block it.\n\nI started a chat for the notes.', createdAt: '2026-01-01T00:01:00Z' }
      ]
    }])
    useConversationStore.getState().setTurns([
      {
        id: 'turn-1', threadId: 'thread-1', status: 'completed', startedAt: '2026-01-01T00:00:00Z', completedAt: '2026-01-01T00:01:00Z', items: [
          { id: 'ask', type: 'userMessage', status: 'completed', text: 'What is blocking the release?', createdAt: '2026-01-01T00:00:00Z' },
          { id: 'thinking', type: 'reasoningContent', status: 'completed', reasoning: '**Checking chats**', createdAt: '2026-01-01T00:00:10Z' },
          { id: 'internal', type: 'agentMessage', status: 'completed', text: 'Internal monologue never shown.', createdAt: '2026-01-01T00:00:50Z' }
        ]
      },
      {
        id: 'turn-silent', threadId: 'thread-1', status: 'completed', startedAt: '2026-01-01T00:02:00Z', completedAt: '2026-01-01T00:02:05Z', items: [
          { id: 'kickoff', type: 'userMessage', status: 'completed', triggerKind: 'kickoff', text: 'Check in' },
          { id: 'no-reply', type: 'mcpToolCall', status: 'completed', mcpServer: 'conductor_channel', toolName: 'no_reply_needed' }
        ]
      }
    ])

    renderWithLocale(<MessageStream />)

    expect(screen.getByTestId('chat-transcript')).toBeInTheDocument()
    expect(screen.getByText('Two things block it.')).toBeInTheDocument()
    expect(screen.getByText('I started a chat for the notes.')).toBeInTheDocument()
    expect(screen.queryByText(/Checking chats/)).toBeNull()
    expect(screen.queryByText(/Internal monologue/)).toBeNull()

    act(() => {
      useOwnedThreadsStore.getState().setRecords([])
      useOwnedChannelStore.getState().reset()
    })
  })

  it('keeps the thinking status through tool calls and reply generation in chat mode', () => {
    const threadId = 'thread-1'
    useOwnedThreadsStore.getState().setRecords([{
      pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor', threadId,
      workspacePath: '/test', fingerprint: '', presentation: 'chat'
    }])
    const turn: ConversationTurn = {
      id: 'turn-1', threadId, status: 'running', startedAt: '2026-01-01T00:00:00Z', items: []
    }
    const reasoning = { id: 'reasoning', type: 'reasoningContent', status: 'completed', reasoning: '**Checking release status**' } as const
    const tool = { id: 'tool', type: 'mcpToolCall', status: 'running', toolName: 'lookup_release' } as const
    const reply = { id: 'reply', type: 'agentMessage', status: 'streaming', phase: 'final', text: 'The release is ready.' } as const
    try {
      useConversationStore.setState({ turns: [turn], activeTurnId: turn.id, turnStatus: 'running' })
      renderWithLocale(<MessageStream />)
      const workingLine = () => within(screen.getByTestId('turn-working-line'))
      expect(workingLine().getByText('Thinking')).toBeInTheDocument()

      act(() => useConversationStore.setState({ turns: [{ ...turn, items: [reasoning, tool] }], activeItemId: tool.id }))
      expect(workingLine().getByText('Checking release status')).toBeInTheDocument()

      act(() => useConversationStore.setState({
        turns: [{ ...turn, items: [reasoning, { ...tool, status: 'completed' }, reply] }],
        activeItemId: reply.id
      }))
      expect(workingLine().getByText('Checking release status')).toBeInTheDocument()

      act(() => useConversationStore.setState({ turnStatus: 'waitingInput' }))
      expect(workingLine().getByText('Waiting for your answer')).toBeInTheDocument()
    } finally {
      act(() => useOwnedThreadsStore.getState().setRecords([]))
    }
  })

  it('sends inline edited text by rolling back before turn/start', async () => {
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/rollback') {
        return {
          thread: {
            id: 'thread-1',
            displayName: 'Test thread',
            status: 'active',
            originChannel: 'dotcraft-desktop',
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
            workspacePath: 'X:\\fixtures\\workspace',
            userId: 'local',
            metadata: {},
            turns: [],
            contextUsage: null
          }
        }
      }
      if (method === 'turn/start') {
        return { turn: { id: 'turn-retry' } }
      }
      return {}
    })
    useConversationStore.setState({
      turns: [{
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'completed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        items: [{
          id: 'u1',
          type: 'userMessage',
          status: 'completed',
          text: 'Original',
          createdAt: new Date().toISOString()
        }]
      }],
      turnStatus: 'idle',
      activeTurnId: null
    })

    renderWithLocale(<MessageStream />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit message text' }), {
      target: { value: 'Edited retry' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(appServerSendRequest.mock.calls.some((call) => call[0] === 'turn/start')).toBe(true))
    expect(appServerSendRequest.mock.calls[0][0]).toBe('thread/rollback')
    expect(appServerSendRequest.mock.calls[0][1]).toMatchObject({ threadId: 'thread-1', numTurns: 1 })
    const turnStart = appServerSendRequest.mock.calls.find((call) => call[0] === 'turn/start')!
    expect(turnStart[1]).toMatchObject({
      threadId: 'thread-1',
      input: [{ type: 'text', text: 'Edited retry' }]
    })
  })

  it('keeps inline draft after turn/start fails and does not rollback twice', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    let turnStartAttempts = 0
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/rollback') {
        return {
          thread: {
            id: 'thread-1',
            displayName: 'Test thread',
            status: 'active',
            originChannel: 'dotcraft-desktop',
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
            workspacePath: 'X:\\fixtures\\workspace',
            userId: 'local',
            metadata: {},
            turns: [],
            contextUsage: null
          }
        }
      }
      if (method === 'turn/start') {
        turnStartAttempts += 1
        if (turnStartAttempts === 1) throw new Error('network down')
        return { turn: { id: 'turn-retry' } }
      }
      return {}
    })
    useConversationStore.setState({
      turns: [{
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'completed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        items: [{
          id: 'u1',
          type: 'userMessage',
          status: 'completed',
          text: 'Original',
          createdAt: new Date().toISOString()
        }]
      }],
      turnStatus: 'idle',
      activeTurnId: null
    })

    renderWithLocale(<MessageStream />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit message text' }), {
      target: { value: 'Edited retry' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(turnStartAttempts).toBe(1))
    expect(screen.getByRole('textbox', { name: 'Edit message text' })).toHaveValue('Edited retry')

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(turnStartAttempts).toBe(2))
    expect(appServerSendRequest.mock.calls.filter((call) => call[0] === 'thread/rollback')).toHaveLength(1)
    consoleError.mockRestore()
  })

  it('does not expose edit on a history tail hidden by empty completion', () => {
    const createdAt = '2026-01-01T00:00:00Z'
    useConversationStore.setState({
      turns: [{
        id: 'turn-1', threadId: 'thread-1', status: 'completed', startedAt: createdAt,
        items: [
          { id: 'user', type: 'userMessage', status: 'completed', text: 'Generate an image', createdAt },
          { id: 'reply', type: 'agentMessage', status: 'completed', text: 'Image saved.', createdAt }
        ]
      }], turnStatus: 'idle', activeTurnId: null
    })
    renderWithLocale(<MessageStream />)
    expect(screen.getByRole('button', { name: 'Edit message' })).toBeInTheDocument()

    act(() => useConversationStore.getState().setTurns([
      ...useConversationStore.getState().turns,
      {
        id: 'turn-2', threadId: 'thread-1', status: 'completed', startedAt: createdAt,
        items: [{
          id: 'notice', type: 'userMessage', status: 'completed', createdAt,
          deliveryMode: 'queued', triggerKind: 'terminal', triggerStatus: 'completed',
          triggerRefId: 'term-1', text: 'Background command finished'
        }]
      }
    ]))

    expect(screen.queryByRole('button', { name: 'Edit message' })).toBeNull()
    expect(useConversationStore.getState().turns).toHaveLength(2)
    expect(appServerSendRequest).not.toHaveBeenCalled()
  })

  it('prevents stale inline edit from rolling back a newer last turn', async () => {
    useConversationStore.setState({
      turns: [{
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'completed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        items: [{
          id: 'u1',
          type: 'userMessage',
          status: 'completed',
          text: 'Original',
          createdAt: new Date().toISOString()
        }]
      }],
      turnStatus: 'idle',
      activeTurnId: null
    })

    renderWithLocale(<MessageStream />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    act(() => {
      useConversationStore.getState().setTurns([
        ...useConversationStore.getState().turns,
        {
          id: 'turn-2',
          threadId: 'thread-1',
          status: 'completed',
          startedAt: new Date().toISOString(),
          items: [{
            id: 'u2',
            type: 'userMessage',
            status: 'completed',
            text: 'Newer message',
            createdAt: new Date().toISOString()
          }]
        }
      ])
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Edit message text' })).toBeNull()
    })
    expect(appServerSendRequest).not.toHaveBeenCalled()
  })

  it('hides Thinking below a pending CreateThread offer card and restores it when the turn continues', () => {
    vi.useFakeTimers()
    const threadId = 'thread-1'
    const turnId = 'turn-offer'
    const callId = 'call-offer-1'
    const createdAt = '2026-01-01T00:00:00Z'
    const offerTool = {
      id: 'item-offer',
      type: 'mcpToolCall' as const,
      status: 'running' as const,
      toolName: 'CreateThread',
      toolCallId: callId,
      arguments: { initiation: 'offer', title: 'Audit login flow' },
      createdAt
    }
    const baseTurn: ConversationTurn = {
      id: turnId,
      threadId,
      status: 'running',
      startedAt: createdAt,
      items: [{ id: 'u1', type: 'userMessage', status: 'completed', text: 'Audit login flow', createdAt }]
    }

    useConversationStore.setState({ turns: [baseTurn], activeTurnId: turnId, turnStatus: 'running' })
    renderWithLocale(<MessageStream />)

    const workingLine = () => screen.getByTestId('turn-working-line')
    expect(workingLine()).not.toHaveAttribute('data-exited')
    expect(within(workingLine()).getByText('Thinking').closest('[data-visible]')).toHaveAttribute('data-visible', 'true')

    act(() => {
      useThreadTasksStore.getState().apply({
        threadId,
        tasks: [{
          id: 'task-offer-1',
          threadId,
          workspacePath: 'X:\\fixtures\\workspace',
          kind: 'offer',
          state: 'pending',
          title: 'Audit login flow',
          defaults: {},
          toolCallId: callId,
          turnId,
          createdAt
        }]
      })
      useConversationStore.setState({
        turns: [{ ...baseTurn, items: [...baseTurn.items, offerTool] }]
      })
    })

    expect(screen.getByRole('group', { name: 'Start this in its own chat?' })).toBeInTheDocument()
    expect(workingLine()).toHaveAttribute('data-exited', 'true')
    const hiddenLabel = within(workingLine()).getByText('Thinking').closest('[data-visible]')
    expect(hiddenLabel).toHaveAttribute('data-visible', 'false')
    expect(hiddenLabel).toHaveAttribute('aria-hidden', 'true')

    act(() => {
      vi.advanceTimersByTime(200)
    })

    act(() => {
      useThreadTasksStore.getState().apply({
        threadId,
        tasks: [{
          id: 'task-offer-1',
          threadId,
          workspacePath: 'X:\\fixtures\\workspace',
          kind: 'offer',
          state: 'keptHere',
          title: 'Audit login flow',
          defaults: {},
          toolCallId: callId,
          turnId,
          createdAt
        }]
      })
      useConversationStore.setState({
        turns: [{ ...baseTurn, items: [...baseTurn.items, { ...offerTool, status: 'completed' }] }]
      })
    })

    expect(workingLine()).not.toHaveAttribute('data-exited')
    const resumedLabel = within(workingLine()).getByText('Thinking').closest('[data-visible]')
    expect(resumedLabel).toHaveAttribute('data-visible', 'true')
    expect(resumedLabel).toHaveAttribute('aria-hidden', 'false')
  })

  it('omits the working line on initial render with a pending offer and keeps it for non-blocking proposals', () => {
    const threadId = 'thread-1'
    const turnId = 'turn-initial-offer'
    const callId = 'call-offer-2'
    const createdAt = '2026-01-01T00:00:00Z'
    const offerTool = {
      id: 'item-offer-2',
      type: 'mcpToolCall' as const,
      status: 'running' as const,
      toolName: 'CreateThread',
      toolCallId: callId,
      arguments: { initiation: 'offer', title: 'Refactor cache' },
      createdAt
    }

    useThreadTasksStore.getState().apply({
      threadId,
      tasks: [{
        id: 'task-offer-2',
        threadId,
        workspacePath: 'X:\\fixtures\\workspace',
        kind: 'offer',
        state: 'pending',
        title: 'Refactor cache',
        defaults: {},
        toolCallId: callId,
        turnId,
        createdAt
      }]
    })
    useConversationStore.setState({
      turns: [{ id: turnId, threadId, status: 'running', startedAt: createdAt, items: [offerTool] }],
      activeTurnId: turnId,
      turnStatus: 'running'
    })

    renderWithLocale(<MessageStream />)
    expect(screen.getByRole('group', { name: 'Start this in its own chat?' })).toBeInTheDocument()
    expect(screen.queryByTestId('turn-working-line')).toBeNull()

    act(() => {
      useThreadTasksStore.getState().apply({
        threadId,
        tasks: [{
          id: 'task-proposal-1',
          threadId,
          workspacePath: 'X:\\fixtures\\workspace',
          kind: 'proposal',
          state: 'pending',
          title: 'Follow-up cleanup',
          prompt: 'Clean up unused helpers',
          defaults: {},
          toolCallId: 'call-proposal-1',
          turnId,
          createdAt
        }]
      })
      useConversationStore.setState({
        turns: [{
          id: turnId,
          threadId,
          status: 'running',
          startedAt: createdAt,
          items: [{
            id: 'item-proposal-1',
            type: 'mcpToolCall',
            status: 'completed',
            toolName: 'CreateThread',
            toolCallId: 'call-proposal-1',
            arguments: { initiation: 'ownInitiative', title: 'Follow-up cleanup', prompt: 'Clean up unused helpers' },
            createdAt
          }]
        }]
      })
    })

    const workingLine = screen.getByTestId('turn-working-line')
    expect(workingLine).not.toHaveAttribute('data-exited')
    expect(within(workingLine).getByText('Thinking').closest('[data-visible]')).toHaveAttribute('data-visible', 'true')
  })

  it('drops the pinned offer slot once the accepted offer starts so no empty gap remains below the folded summary', () => {
    const threadId = 'thread-1'
    const turnId = 'turn-started-offer'
    const callId = 'call-offer-started'
    const createdAt = '2026-01-01T00:00:00Z'
    const completedAt = '2026-01-01T00:00:55Z'

    useThreadTasksStore.getState().apply({
      threadId,
      tasks: [{
        id: 'task-offer-started',
        threadId,
        workspacePath: 'X:\fixtures\workspace',
        kind: 'offer',
        state: 'pending',
        title: 'Investigate slow startup',
        defaults: {},
        toolCallId: callId,
        turnId,
        createdAt
      }]
    })
    useConversationStore.setState({
      turns: [{
        id: turnId,
        threadId,
        status: 'completed',
        startedAt: createdAt,
        completedAt,
        items: [
          { id: 'u1', type: 'userMessage', status: 'completed', text: 'Check startup', createdAt },
          { id: 'search-1', type: 'mcpToolCall', status: 'completed', toolName: 'SearchTools', createdAt },
          {
            id: 'item-offer-started',
            type: 'mcpToolCall',
            status: 'completed',
            toolName: 'CreateThread',
            toolCallId: callId,
            arguments: { initiation: 'offer', title: 'Investigate slow startup' },
            createdAt
          },
          { id: 'answer-1', type: 'agentMessage', status: 'completed', text: 'Started in its own chat.', createdAt: completedAt }
        ]
      }],
      activeTurnId: null,
      turnStatus: 'idle'
    })

    const { container } = renderWithLocale(<MessageStream />)
    expect(screen.getByRole('group', { name: 'Start this in its own chat?' })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-testid="conversation-flow-item"][data-kind="tool"]')).toHaveLength(1)

    act(() => {
      useThreadTasksStore.getState().apply({
        threadId,
        tasks: [{
          id: 'task-offer-started',
          threadId,
          workspacePath: 'X:\fixtures\workspace',
          kind: 'offer',
          state: 'started',
          title: 'Investigate slow startup',
          defaults: {},
          toolCallId: callId,
          turnId,
          createdAt
        }]
      })
    })

    expect(screen.queryByRole('group', { name: 'Start this in its own chat?' })).toBeNull()
    expect(container.querySelectorAll('[data-testid="conversation-flow-item"][data-kind="tool"]')).toHaveLength(0)
    expect(screen.getByText('Started in its own chat.')).toBeInTheDocument()
  })
})
