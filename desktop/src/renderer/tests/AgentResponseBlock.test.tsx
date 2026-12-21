import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { AgentResponseBlock } from '../components/conversation/AgentResponseBlock'
import { useUIStore } from '../stores/uiStore'
import { activateThreadConversation, createThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useThreadStore } from '../stores/threadStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { CORE_TOOL_PRESENTATION_IDS } from '../utils/toolRendererRegistry'
import { withTestCorePresentation, coreToolFields } from './testToolPresentation'
import { installDesktopApiMock } from './desktopApiMock'
import { makeSpawn } from './subAgentFixtures'

vi.mock('../components/conversation/McpAppView', () => ({
  McpAppView: ({ item }: { item: ConversationItem }) => (
    <div data-testid="mcp-app-view">MCP App: {item.toolName}</div>
  )
}))

function makeCreatePlanItem(
  id: string,
  title: string,
  createdAt: string
): ConversationItem {
  return withTestCorePresentation({
    id,
    type: 'toolCall',
    status: 'completed',
    toolCallId: `${id}-call`,
    toolName: 'CreatePlan', ...coreToolFields('CreatePlan'),
    arguments: {
      title,
      overview: `${title} overview`,
      plan: `# ${title}\n\n- keep visible`
    },
    success: true,
    createdAt
  }, CORE_TOOL_PRESENTATION_IDS.createPlan)
}

beforeEach(() => {
  useConversationStore.getState().reset()
  useConnectionStore.getState().reset()
  useThreadStore.getState().reset()
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
  useUIStore.getState().setShowThinkingContent(true)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('AgentResponseBlock tool output images', () => {
  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) }
    })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
  })

  it('opens tool images by default and keeps a manual collapse as images arrive', () => {
    const turn: ConversationTurn = {
      id: 'turn-tool-image',
      threadId: 'thread-1',
      status: 'running',
      startedAt: '2026-06-10T11:50:00.000Z',
      items: [{
        id: 'tool-image',
        type: 'toolCall',
        status: 'completed',
        toolCallId: 'call-image',
        toolName: 'ReadFile',
        source: { kind: 'CoreNative', sourceId: 'core-native', sourceToolId: 'ReadFile' },
        presentation: { presentationId: 'core.read-file', options: { operation: 'read' } },
        arguments: { path: 'diagram.png' },
        contentItems: [
          { type: 'text', text: 'Viewed diagram.png' },
          { type: 'image', mediaType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=' }
        ],
        success: true,
        createdAt: '2026-06-10T11:50:00.500Z'
      }]
    }

    const block = (items: ConversationItem[]) => (
      <LocaleProvider>
        <AgentResponseBlock turn={{ ...turn, items }} isRunning />
      </LocaleProvider>
    )
    const { rerender } = render(block(turn.items))

    fireEvent.load(screen.getByAltText('Tool output image 1'))
    const imageRow = screen.getByRole('button', { name: 'Viewed an image' })
    expect(imageRow).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Preview tool output image 1' })).toBeVisible()
    fireEvent.click(imageRow)
    rerender(block([...turn.items, { ...turn.items[0], id: 'another-image', toolCallId: 'another-call' }]))
    fireEvent.load(screen.getByAltText('Tool output image 2'))
    const updatedRow = screen.getByRole('button', { name: 'Viewed 2 images' })
    expect(updatedRow).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(updatedRow)
    expect(screen.getByRole('button', { name: 'Preview tool output image 2' })).toBeVisible()
  })
})

describe('AgentResponseBlock interactive card pinning', () => {
  beforeEach(() => {
    installDesktopApiMock({
        settings: {
          get: async () => ({ locale: 'en' })
        },
        appServer: {
          sendRequest: vi.fn().mockResolvedValue({})
        },
        shell: {
          openExternal: vi.fn().mockResolvedValue(undefined)
        }
      })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
  })

  function makeInteractiveCardItem(
    id: string,
    toolName: string,
    resourceUri: string,
    createdAt: string
  ): ConversationItem {
    return {
      id,
      type: 'toolCall',
      status: 'completed',
      toolCallId: `${id}-call`,
      toolName,
      arguments: {},
      success: true,
      createdAt,
      source: { kind: 'Mcp', sourceId: 'workflow' },
      toolUi: { resourceUri, prefersBorder: true, domain: toolName }
    }
  }

  it('does not restore a private iframe without live authority', () => {
    const turn: ConversationTurn = {
      id: 'turn-pinned-card',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:30:00.000Z',
      completedAt: '2026-06-10T11:30:06.000Z',
      items: [
        {
          id: 'tool-read',
          type: 'toolCall',
          status: 'completed',
          toolCallId: 'call-read',
          toolName: 'ReadFile', ...coreToolFields('ReadFile'),
          source: { kind: 'CoreNative', sourceId: 'core-native', sourceToolId: 'ReadFile' },
          arguments: { path: 'src/main.ts' },
          success: true,
          createdAt: '2026-06-10T11:30:01.000Z'
        },
        makeInteractiveCardItem('card-board', 'ListBoardItems', 'ui://workflow/board.html', '2026-06-10T11:30:03.000Z'),
        {
          id: 'assistant-final',
          type: 'agentMessage',
          status: 'completed',
          text: 'here is the board',
          createdAt: '2026-06-10T11:30:05.000Z'
        }
      ]
    }

    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    expect(container.querySelector('.interactive-tool-view__frame')).toBeNull()
    expect(screen.getByText('here is the board')).toBeInTheDocument()
    expect(screen.getByText(/Worked for/)).toBeInTheDocument()
    expect(screen.queryByText('Read main.ts')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Worked for/ }))
    fireEvent.click(screen.getByRole('button', { name: /Called a tool, explored a file/ }))
    expect(screen.getByText('Read main.ts')).toBeInTheDocument()
  })

  it('does not restore a private iframe from persisted items', () => {
    const turn: ConversationTurn = {
      id: 'turn-two-cards',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:40:00.000Z',
      completedAt: '2026-06-10T11:40:09.000Z',
      items: [
        makeInteractiveCardItem('card-first', 'ListBoardItems', 'ui://workflow/board.html', '2026-06-10T11:40:01.000Z'),
        {
          id: 'tool-read',
          type: 'toolCall',
          status: 'completed',
          toolCallId: 'call-read',
          toolName: 'ReadFile', ...coreToolFields('ReadFile'),
          source: { kind: 'CoreNative', sourceId: 'core-native', sourceToolId: 'ReadFile' },
          arguments: { path: 'src/main.ts' },
          success: true,
          createdAt: '2026-06-10T11:40:02.000Z'
        },
        makeInteractiveCardItem('card-latest', 'GetBoardItem', 'ui://workflow/item.html', '2026-06-10T11:40:05.000Z'),
        {
          id: 'assistant-final',
          type: 'agentMessage',
          status: 'completed',
          text: 'opened the item',
          createdAt: '2026-06-10T11:40:07.000Z'
        }
      ]
    }

    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    expect(container.querySelector('iframe[title="GetBoardItem"]')).toBeNull()
    expect(container.querySelector('iframe[title="ListBoardItems"]')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Worked for/ }))
    expect(container.querySelector('iframe[title="ListBoardItems"]')).toBeNull()
  })

  it('keeps a plan but not a private iframe without live authority', () => {
    const turn: ConversationTurn = {
      id: 'turn-plan-and-card',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:50:00.000Z',
      completedAt: '2026-06-10T11:50:09.000Z',
      items: [
        makeCreatePlanItem('plan-1', 'My Plan', '2026-06-10T11:50:01.000Z'),
        {
          id: 'tool-read',
          type: 'toolCall',
          status: 'completed',
          toolCallId: 'call-read',
          toolName: 'ReadFile', ...coreToolFields('ReadFile'),
          source: { kind: 'CoreNative', sourceId: 'core-native', sourceToolId: 'ReadFile' },
          arguments: { path: 'src/main.ts' },
          success: true,
          createdAt: '2026-06-10T11:50:02.000Z'
        },
        makeInteractiveCardItem('card-board', 'ListBoardItems', 'ui://workflow/board.html', '2026-06-10T11:50:04.000Z'),
        {
          id: 'assistant-final',
          type: 'agentMessage',
          status: 'completed',
          text: 'plan and board',
          createdAt: '2026-06-10T11:50:07.000Z'
        }
      ]
    }

    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    expect(screen.getByText('My Plan')).toBeInTheDocument()
    expect(container.querySelector('.interactive-tool-view__frame')).toBeNull()
    expect(screen.queryByText('Read main.ts')).toBeNull()
  })
})

describe('AgentResponseBlock subagent endings', () => {
  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      appServer: { sendRequest: vi.fn().mockResolvedValue({}) },
      shell: { openExternal: vi.fn().mockResolvedValue(undefined) }
    })
    useThreadStore.setState({ activeThreadId: 'parent-B' })
  })

  it('shows an ending drained into the running turn as a way to open that subagent', () => {
    const ending: ConversationItem = {
      id: 'ending', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', createdAt: '2026-09-02T00:05:00Z',
      triggerKind: 'subagent', triggerLabel: 'Core', triggerRefId: '/root/review_core', triggerStatus: 'completed',
      text: 'Subagent Core finished'
    }
    const turn: ConversationTurn = {
      id: 'turn-endings', threadId: 'parent-B', status: 'running', startedAt: '2026-09-02T00:00:00Z',
      items: [makeSpawn(), ending]
    }
    useConversationStore.setState({ turns: [turn] })

    render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} isRunning />
      </LocaleProvider>
    )

    expect(screen.getAllByRole('button', { name: 'Open subagent Core' })).toHaveLength(2)
  })

  it('keeps endings inside the folded work of a finished turn', () => {
    const ending = (id: string, label: string): ConversationItem => ({
      id, type: 'userMessage', status: 'completed', deliveryMode: 'guidance', createdAt: '2026-09-02T00:05:00Z',
      triggerKind: 'subagent', triggerLabel: label, triggerRefId: `/root/${label}`, triggerStatus: 'completed',
      text: `Subagent ${label} finished`
    })
    const turn: ConversationTurn = {
      id: 'turn-ended', threadId: 'parent-B', status: 'completed', startedAt: '2026-09-02T00:00:00Z', completedAt: '2026-09-02T00:10:00Z',
      items: [
        makeSpawn(),
        ending('ending-a', 'review_a'),
        ending('ending-b', 'review_b'),
        { id: 'final', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Done.', createdAt: '2026-09-02T00:09:00Z' }
      ]
    }
    useConversationStore.setState({ turns: [turn] })

    render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    expect(screen.getByText('Done.')).toBeInTheDocument()
    expect(screen.queryByText(/review_a/)).toBeNull()
  })
})

describe('AgentResponseBlock summary turns', () => {
  function SummaryTurn(): JSX.Element | null {
    const turn = useConversationStore((s) => s.turns[0])
    return turn ? <AgentResponseBlock turn={turn} /> : null
  }

  it('loads the folded work of a summary turn when it is opened', async () => {
    let finishRead: (value: unknown) => void = () => {}
    const sendRequest = vi.fn((method: string, _params: unknown, _timeout: unknown, options?: { onResponse?: (result: unknown) => void }) => method === 'thread/items/list'
      ? new Promise((resolve) => { finishRead = (value) => { options?.onResponse?.(value); resolve(value) } })
      : Promise.resolve({}))
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      appServer: { sendRequest },
      shell: { openExternal: vi.fn().mockResolvedValue(undefined) }
    })
    createThreadConversation('thread-s')
    activateThreadConversation('thread-s')
    useThreadStore.setState({ activeThreadId: 'thread-s' })
    const final = { id: 'final', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Done.', createdAt: '2026-09-02T00:09:00Z' }
    const turn: ConversationTurn = {
      id: 'turn-s', threadId: 'thread-s', status: 'completed', startedAt: '2026-09-02T00:00:00Z', completedAt: '2026-09-02T00:10:00Z',
      items: [final as ConversationItem],
      summary: { itemCount: 3 }
    }
    useConversationStore.getState().setTurns([turn])

    render(<LocaleProvider><SummaryTurn /></LocaleProvider>)
    expect(sendRequest).not.toHaveBeenCalledWith('thread/items/list', expect.anything())

    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(await screen.findByRole('status', { name: "Loading this turn's work" })).toBeInTheDocument()
    expect(sendRequest).toHaveBeenCalledWith('thread/items/list', expect.objectContaining({ threadId: 'thread-s', turnId: 'turn-s' }), undefined, expect.objectContaining({ onResponse: expect.any(Function) }))

    await act(async () => finishRead({
      data: [
        { turnId: 'turn-s', item: { id: 'commentary', type: 'agentMessage', status: 'completed', createdAt: '2026-09-02T00:01:00Z', payload: { text: 'Checking.', phase: 'commentary' } } },
        { turnId: 'turn-s', item: { id: 'reasoning', type: 'reasoningContent', status: 'completed', createdAt: '2026-09-02T00:02:00Z', payload: { text: 'thinking' } } },
        { turnId: 'turn-s', item: { ...final, payload: { text: 'Done.', phase: 'final' } } }
      ],
      nextCursor: null
    }))
    await waitFor(() => expect(useConversationStore.getState().turns[0].summary).toBeUndefined())
    expect(useConversationStore.getState().turns[0].items.map((item) => item.id)).toEqual(['commentary', 'reasoning', 'final'])
  })
})

describe('AgentResponseBlock mid-turn user message ordering', () => {
  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      appServer: { sendRequest: vi.fn().mockResolvedValue({}) },
      shell: { openExternal: vi.fn().mockResolvedValue(undefined) }
    })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
  })

  function expectDomOrder(elements: HTMLElement[]): void {
    for (let i = 0; i < elements.length - 1; i++) {
      const relation = elements[i].compareDocumentPosition(elements[i + 1])
      expect(
        Boolean(relation & Node.DOCUMENT_POSITION_FOLLOWING),
        `Expected "${elements[i].textContent?.trim()}" to precede "${elements[i + 1].textContent?.trim()}"`
      ).toBe(true)
    }
  }

  it('keeps mid-turn user bubbles visible while collapsed and restores them to chronological order when expanded', () => {
    const turn: ConversationTurn = {
      id: 'turn-mid-guidance',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T12:00:00.000Z',
      completedAt: '2026-06-10T12:00:30.000Z',
      items: [
        {
          id: 'prompt-0',
          type: 'userMessage',
          status: 'completed',
          text: 'Initial request',
          createdAt: '2026-06-10T12:00:00.000Z'
        },
        {
          id: 'commentary-1',
          type: 'agentMessage',
          status: 'completed',
          phase: 'commentary',
          text: 'Step one work',
          createdAt: '2026-06-10T12:00:02.000Z'
        },
        {
          id: 'guidance-1',
          type: 'userMessage',
          status: 'completed',
          deliveryMode: 'guidance',
          text: 'First mid-turn steer',
          createdAt: '2026-06-10T12:00:08.000Z'
        },
        {
          id: 'commentary-2',
          type: 'agentMessage',
          status: 'completed',
          phase: 'commentary',
          text: 'Step two work',
          createdAt: '2026-06-10T12:00:12.000Z'
        },
        {
          id: 'guidance-2',
          type: 'userMessage',
          status: 'completed',
          deliveryMode: 'guidance',
          text: 'Second mid-turn steer',
          createdAt: '2026-06-10T12:00:18.000Z'
        },
        {
          id: 'commentary-3',
          type: 'agentMessage',
          status: 'completed',
          phase: 'commentary',
          text: 'Step three work',
          createdAt: '2026-06-10T12:00:22.000Z'
        },
        {
          id: 'final-1',
          type: 'agentMessage',
          status: 'completed',
          phase: 'final',
          text: 'Final summary reply',
          createdAt: '2026-06-10T12:00:28.000Z'
        }
      ]
    }
    useConversationStore.setState({ turns: [turn] })

    render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    const toggle = screen.getByRole('button', { name: /Worked for/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    const firstBubble = screen.getByText('First mid-turn steer')
    const secondBubble = screen.getByText('Second mid-turn steer')
    expect(screen.queryByText('Step one work')).toBeNull()
    expect(screen.queryByText('Step two work')).toBeNull()
    expect(screen.queryByText('Step three work')).toBeNull()
    expectDomOrder([
      toggle,
      firstBubble,
      secondBubble,
      screen.getByText('Final summary reply')
    ])

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('First mid-turn steer')).toBe(firstBubble)
    expect(screen.getByText('Second mid-turn steer')).toBe(secondBubble)

    expectDomOrder([
      toggle,
      screen.getByText('Step one work'),
      firstBubble,
      screen.getByText('Step two work'),
      secondBubble,
      screen.getByText('Step three work'),
      screen.getByText('Final summary reply')
    ])

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('First mid-turn steer')).toBe(firstBubble)
    expect(screen.getByText('Second mid-turn steer')).toBe(secondBubble)
    expect(firstBubble.closest('[inert]')).toBeNull()
    expect(secondBubble.closest('[inert]')).toBeNull()
    expect(screen.getByText('Step one work').closest('[inert]')).not.toBeNull()
    expect(screen.getByText('Step two work').closest('[inert]')).not.toBeNull()
    expect(screen.getByText('Step three work').closest('[inert]')).not.toBeNull()
  })

  it('folds work around a mid-turn user bubble when a running turn finishes and restores order on expand', () => {
    const baseItems: ConversationItem[] = [
      { id: 'prompt-0', type: 'userMessage', status: 'completed', text: 'Run checks', createdAt: '2026-06-10T12:10:00.000Z' },
      { id: 'c1', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'Before steer', createdAt: '2026-06-10T12:10:02.000Z' },
      { id: 'g1', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text: 'Include lint', createdAt: '2026-06-10T12:10:05.000Z' },
      { id: 'c2', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'After steer', createdAt: '2026-06-10T12:10:08.000Z' }
    ]
    const runningTurn: ConversationTurn = {
      id: 'turn-live-to-done',
      threadId: 'thread-1',
      status: 'running',
      startedAt: '2026-06-10T12:10:00.000Z',
      items: baseItems
    }
    const completedTurn: ConversationTurn = {
      ...runningTurn,
      status: 'completed',
      completedAt: '2026-06-10T12:10:15.000Z',
      items: [
        ...baseItems,
        { id: 'final', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Checks green.', createdAt: '2026-06-10T12:10:14.000Z' }
      ]
    }
    useConversationStore.setState({ turns: [runningTurn] })

    const { rerender } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={runningTurn} isRunning />
      </LocaleProvider>
    )
    expectDomOrder([
      screen.getByText('Before steer'),
      screen.getByText('Include lint'),
      screen.getByText('After steer')
    ])

    useConversationStore.setState({ turns: [completedTurn] })
    rerender(
      <LocaleProvider>
        <AgentResponseBlock turn={completedTurn} />
      </LocaleProvider>
    )

    const toggle = screen.getByRole('button', { name: /Worked for/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Include lint').closest('[inert]')).toBeNull()
    expect(screen.getByText('Before steer').closest('[inert]')).not.toBeNull()
    expect(screen.getByText('After steer').closest('[inert]')).not.toBeNull()

    fireEvent.click(toggle)
    expectDomOrder([
      toggle,
      screen.getByText('Before steer'),
      screen.getByText('Include lint'),
      screen.getByText('After steer'),
      screen.getByText('Checks green.')
    ])
  })

  it('does not show a disclosure toggle when only mid-turn user bubbles precede the final reply', () => {
    const turn: ConversationTurn = {
      id: 'turn-only-guidance',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T12:20:00.000Z',
      completedAt: '2026-06-10T12:20:05.000Z',
      items: [
        { id: 'prompt-0', type: 'userMessage', status: 'completed', text: 'Hi', createdAt: '2026-06-10T12:20:00.000Z' },
        { id: 'g1', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text: 'Quick note', createdAt: '2026-06-10T12:20:02.000Z' },
        { id: 'final', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Got it.', createdAt: '2026-06-10T12:20:04.000Z' }
      ]
    }
    useConversationStore.setState({ turns: [turn] })

    render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull()
    expectDomOrder([
      screen.getByText('Quick note'),
      screen.getByText('Got it.')
    ])
  })

})

describe('AgentResponseBlock streaming activity header', () => {
  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) }
    })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
  })

  it('omits the Working header while streaming direct text without tool calls and on completion', () => {
    useUIStore.getState().setShowThinkingContent(false)
    const streamingTurn: ConversationTurn = {
      id: 'turn-direct-stream',
      threadId: 'thread-1',
      status: 'running',
      startedAt: '2026-06-10T12:25:00.000Z',
      items: [
        { id: 'prompt-0', type: 'userMessage', status: 'completed', text: 'Hi', createdAt: '2026-06-10T12:25:00.000Z' },
        { id: 'r-0', type: 'reasoningContent', status: 'completed', reasoning: 'Quick thought', createdAt: '2026-06-10T12:25:01.000Z' },
        { id: 'msg-0', type: 'agentMessage', status: 'streaming', text: 'Hello there', createdAt: '2026-06-10T12:25:02.000Z' }
      ]
    }
    useConversationStore.setState({ turns: [streamingTurn], activeItemId: 'msg-0', streamingMessage: 'Hello there' })

    const { container, rerender } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={streamingTurn} isRunning streamingMessage="Hello there" />
      </LocaleProvider>
    )

    expect(container).toHaveTextContent('Hello there')
    expect(screen.queryByText(/Working/)).toBeNull()

    const completedTurn: ConversationTurn = {
      ...streamingTurn,
      status: 'completed',
      completedAt: '2026-06-10T12:25:05.000Z',
      items: [
        streamingTurn.items[0],
        streamingTurn.items[1],
        { id: 'msg-0', type: 'agentMessage', status: 'completed', text: 'Hello there', createdAt: '2026-06-10T12:25:02.000Z' }
      ]
    }
    act(() => {
      useConversationStore.setState({ turns: [completedTurn], activeItemId: null, streamingMessage: '' })
    })
    rerender(
      <LocaleProvider>
        <AgentResponseBlock turn={completedTurn} />
      </LocaleProvider>
    )

    expect(screen.getByText('Hello there')).toBeInTheDocument()
    expect(screen.queryByText(/Working|Worked/)).toBeNull()
  })

  it('keeps process inline without a Working header while running and folds into Worked for on completion', () => {
    useUIStore.getState().setShowThinkingContent(false)
    const streamingTurn: ConversationTurn = {
      id: 'turn-tool-after-text',
      threadId: 'thread-1',
      status: 'running',
      startedAt: '2026-06-10T12:30:00.000Z',
      items: [
        { id: 'prompt-0', type: 'userMessage', status: 'completed', text: 'Check file', createdAt: '2026-06-10T12:30:00.000Z' },
        { id: 'msg-0', type: 'agentMessage', status: 'streaming', text: 'Checking now.', createdAt: '2026-06-10T12:30:01.000Z' }
      ]
    }
    useConversationStore.setState({ turns: [streamingTurn], activeItemId: 'msg-0', streamingMessage: 'Checking now.' })

    const { container, rerender } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={streamingTurn} isRunning streamingMessage="Checking now." />
      </LocaleProvider>
    )
    expect(screen.queryByText(/Working/)).toBeNull()

    const withToolAndReply: ConversationTurn = {
      ...streamingTurn,
      items: [
        streamingTurn.items[0],
        { id: 'msg-0', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'Checking now.', createdAt: '2026-06-10T12:30:01.000Z' },
        { id: 'tool-1', type: 'toolCall', status: 'completed', toolName: 'ReadFile', arguments: { path: 'main.ts' }, success: true, createdAt: '2026-06-10T12:30:02.000Z' },
        { id: 'msg-1', type: 'agentMessage', status: 'streaming', text: 'Looks good.', createdAt: '2026-06-10T12:30:03.000Z' }
      ]
    }
    act(() => {
      useConversationStore.setState({ turns: [withToolAndReply], activeItemId: 'msg-1', streamingMessage: 'Looks good.' })
    })
    rerender(
      <LocaleProvider>
        <AgentResponseBlock turn={withToolAndReply} isRunning streamingMessage="Looks good." />
      </LocaleProvider>
    )

    expect(screen.queryByText(/Working/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull()
    expect(screen.getByText('Checking now.').closest('[inert]')).toBeNull()
    expect(container).toHaveTextContent('Looks good.')

    const completedTurn: ConversationTurn = {
      ...withToolAndReply,
      status: 'completed',
      completedAt: '2026-06-10T12:30:05.000Z',
      items: [
        ...withToolAndReply.items.slice(0, 3),
        { id: 'msg-1', type: 'agentMessage', status: 'completed', text: 'Looks good.', createdAt: '2026-06-10T12:30:03.000Z' }
      ]
    }
    act(() => {
      useConversationStore.setState({ turns: [completedTurn], activeItemId: null, streamingMessage: '' })
    })
    rerender(
      <LocaleProvider>
        <AgentResponseBlock turn={completedTurn} />
      </LocaleProvider>
    )

    expect(screen.getByRole('button', { name: /Worked for/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Looks good.')).toBeInTheDocument()
  })
})
