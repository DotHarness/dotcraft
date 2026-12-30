import { Profiler } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { AgentResponseBlock } from '../components/conversation/AgentResponseBlock'
import { useConversationStore } from '../stores/conversationStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { openThreadState } from '../stores/threadState'
import { coreToolFields } from './testToolPresentation'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import type { ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'
import { makeSubAgent, makeSubAgentThread } from './subAgentFixtures'

const asked: ConversationTurn = {
  id: 'turn-asked',
  threadId: 'thread-1',
  status: 'completed',
  startedAt: '2026-06-10T11:00:00.000Z',
  completedAt: '2026-06-10T11:00:10.000Z',
  items: [
    { id: 'prompt', type: 'userMessage', status: 'completed', text: 'clean up', createdAt: '2026-06-10T11:00:00.000Z' },
    { id: 'progress', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'waiting for the build', createdAt: '2026-06-10T11:00:05.000Z' }
  ]
}

const woken: ConversationTurn = {
  id: 'turn-woken',
  threadId: 'thread-1',
  status: 'completed',
  startedAt: '2026-06-10T11:05:00.000Z',
  completedAt: '2026-06-10T11:05:20.000Z',
  items: [
    { id: 'ended', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'terminal', triggerLabel: 'npm run build', triggerStatus: 'completed', triggerRefId: 'call-build' },
    { id: 'answer', type: 'agentMessage', status: 'completed', phase: 'final', text: 'the build passed', createdAt: '2026-06-10T11:05:15.000Z' }
  ]
}

const completions = (turnIds: readonly string[]) => <span data-testid={`completion-${turnIds.join('+')}`} />

beforeEach(() => {
  openThreadState(asked.threadId)
  useConversationStore.getState().reset()
  useUIStore.setState({ responseChangesScope: null })
  useThreadStore.setState({ runtimeSnapshots: new Map() })
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
  installDesktopApiMock({
    settings: { get: async () => ({ locale: 'en' }) },
    appServer: { sendRequest: vi.fn().mockResolvedValue({}) }
  })
})

describe('AgentResponseBlock responses spanning turns', () => {
  it.each(['idle', 'cacheExpired'])('keeps the %s summary accessible outside collapsed work', reason => {
    const turn: ConversationTurn = {
      ...asked,
      items: [
        asked.items[0],
        { id: 'notice', type: 'systemNotice', status: 'completed', systemNotice: {
          kind: 'compacted', mode: 'partial', trigger: 'auto', reason
        } },
        asked.items[1],
        woken.items[1]
      ]
    }
    render(<LocaleProvider><AgentResponseBlock turn={turn} /></LocaleProvider>)
    expect(screen.getByRole('separator', { name: /.+/ }).closest('[inert]')).toBeNull()
    expect(screen.queryByText(asked.items[1].text!)).not.toBeInTheDocument()
  })

  it('folds the earlier turns of a response into the one process of its last turn', () => {
    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={woken} leadingTurns={[asked]} />
      </LocaleProvider>
    )

    expect(screen.getByText('the build passed')).toBeInTheDocument()
    expect(screen.queryByText('waiting for the build')).toBeNull()
    const toggles = container.querySelectorAll('button[aria-expanded]')
    expect(toggles).toHaveLength(1)

    fireEvent.click(toggles[0])

    expect(toggles[0]).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('waiting for the build').closest('[data-turn-id]')).toHaveAttribute('data-turn-id', 'turn-asked')
    expect(container.querySelectorAll('button[aria-expanded]')).toHaveLength(1)
  })

  it('holds the answer actions and completion results until background work ends', () => {
    useThreadStore.getState().applyRuntimeSnapshot('thread-1', { hasBackgroundWork: true }, { isDesktopOrigin: false })
    render(
      <LocaleProvider>
        <AgentResponseBlock turn={woken} isLastTurn isLastVisibleTurn renderTurnCompletion={completions} />
      </LocaleProvider>
    )

    expect(screen.queryByTestId('agent-message-footer')).toBeNull()
    expect(screen.queryByTestId('completion-turn-woken')).toBeNull()

    act(() => {
      useThreadStore.getState().applyRuntimeSnapshot('thread-1', { hasBackgroundWork: false }, { isDesktopOrigin: false })
    })

    expect(screen.getByTestId('agent-message-footer')).toBeInTheDocument()
    expect(screen.getByTestId('completion-turn-woken')).toBeInTheDocument()
  })

  it.each([
    ['a single turn', { ...asked, items: [...asked.items, woken.items[1]] }, []],
    ['a continued response', woken, [asked]]
  ])('keeps %s expanded while background work is running and folds once it ends', (_label, turn, leadingTurns) => {
    useThreadStore.getState().applyRuntimeSnapshot('thread-1', { hasBackgroundWork: true }, { isDesktopOrigin: false })
    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={turn} leadingTurns={leadingTurns} isLastTurn isLastVisibleTurn />
      </LocaleProvider>
    )

    expect(screen.getByText('waiting for the build')).toBeInTheDocument()
    expect(screen.getByText('the build passed')).toBeInTheDocument()
    expect(container.querySelectorAll('button[aria-expanded]')).toHaveLength(0)

    act(() => {
      useThreadStore.getState().applyRuntimeSnapshot('thread-1', { hasBackgroundWork: false }, { isDesktopOrigin: false })
    })

    const toggles = container.querySelectorAll('button[aria-expanded]')
    expect(toggles).toHaveLength(1)
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens Changes for every turn in the settled response', () => {
    const conversation = useConversationStore.getState()
    conversation.setWorkspacePath('/workspace')
    conversation.onTurnDiffUpdated({ turnId: asked.id, diff: [
      'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1 +1 @@', '-old', '+new', ''
    ].join('\n') })
    conversation.onTurnDiffUpdated({ turnId: woken.id, diff: [
      'diff --git a/b.ts b/b.ts', '--- a/b.ts', '+++ b/b.ts', '@@ -1 +1 @@', '-old', '+new', ''
    ].join('\n') })
    render(<LocaleProvider><AgentResponseBlock turn={woken} leadingTurns={[asked]} /></LocaleProvider>)

    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(useUIStore.getState().responseChangesScope).toEqual({ threadId: asked.threadId, turnIds: [asked.id, woken.id] })
  })

  it('keeps the checklist through a task wake with no new TodoWrite, then hides it when the response settles', () => {
    useThreadStore.setState({ activeThreadId: asked.threadId })
    useConversationStore.getState().onPlanUpdated({
      title: '', todos: [{ id: 'verify', content: 'Verify the build', status: 'in_progress' }]
    })
    const withChecklist: ConversationTurn = {
      ...asked, items: [...asked.items, { id: 'todo', status: 'completed', type: 'toolCall', toolName: 'TodoWrite',
        ...coreToolFields('TodoWrite'), success: true }]
    }
    useThreadStore.getState().applyRuntimeSnapshot(asked.threadId, { hasBackgroundWork: true }, { isDesktopOrigin: false })

    render(<LocaleProvider><AgentResponseBlock turn={woken} leadingTurns={[withChecklist]} isLastTurn isLastVisibleTurn /></LocaleProvider>)

    expect(screen.getByRole('region', { name: /To-dos/ })).toBeInTheDocument()
    act(() => useThreadStore.getState().applyRuntimeSnapshot(asked.threadId, { hasBackgroundWork: false }, { isDesktopOrigin: false }))
    expect(screen.queryByRole('region', { name: /To-dos/ })).not.toBeInTheDocument()
  })

  it('shows no completion results for an answered earlier turn while the response continues', () => {
    const answered: ConversationTurn = {
      ...asked,
      items: [asked.items[0], { ...asked.items[1], phase: 'final', text: 'the build is running' }]
    }
    const running: ConversationTurn = { ...woken, status: 'running', completedAt: undefined, items: [woken.items[0]] }
    render(
      <LocaleProvider>
        <AgentResponseBlock turn={running} leadingTurns={[answered]} isRunning isLastTurn isLastVisibleTurn renderTurnCompletion={completions} />
      </LocaleProvider>
    )

    expect(screen.getByText('the build is running')).toBeInTheDocument()
    expect(screen.queryByTestId('completion-turn-asked')).toBeNull()
  })

  it('names a subagent that woke a continuing turn with the row its ending shows mid-turn', () => {
    const reviewed: ConversationTurn = {
      ...woken,
      items: [
        { id: 'reviewed', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagent', triggerLabel: 'reviewer', triggerStatus: 'completed', triggerRefId: '/root/reviewer' },
        woken.items[1]
      ]
    }
    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={reviewed} leadingTurns={[asked]} />
      </LocaleProvider>
    )

    fireEvent.click(container.querySelector('button[aria-expanded]')!)

    expect(screen.getByTestId('subagent-ending-chips')).toHaveTextContent('reviewer')
  })

  it('adds nothing for a subagent message that continues a response', () => {
    const mailed: ConversationTurn = {
      ...woken,
      items: [
        { id: 'mail', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagentMailbox', triggerLabel: 'helper', triggerRefId: '/root/helper' },
        woken.items[1]
      ]
    }
    render(
      <LocaleProvider>
        <AgentResponseBlock turn={mailed} leadingTurns={[asked]} />
      </LocaleProvider>
    )

    expect(screen.queryByRole('button', { name: 'Show the subagent' })).toBeNull()
  })

  it('opens a sender that is not a direct child from the turn its message started', () => {
    const helper = makeSubAgent({
      childThreadId: 'helper-thread', parentThreadId: 'worker-thread', agentPath: '/root/worker/helper', nickname: 'helper',
      threadSummary: makeSubAgentThread('helper-thread', { kind: 'subagent', subAgent: { rootThreadId: 'thread-1', parentThreadId: 'worker-thread' } })
    })
    useThreadStore.setState({ activeThreadId: 'thread-1', activeThread: makeSubAgentThread('thread-1') })
    useSubAgentStore.setState({ childrenByParent: new Map([['worker-thread', [helper]]]), selectedChildByParent: new Map() })
    const mailed: ConversationTurn = {
      ...woken,
      items: [
        { id: 'mail', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagentMailbox', triggerLabel: 'helper', triggerRefId: '/root/worker/helper' },
        woken.items[1]
      ]
    }
    render(
      <LocaleProvider>
        <AgentResponseBlock turn={mailed} />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /helper/ }))

    expect(useSubAgentStore.getState().selectedChildByParent.get('thread-1')).toBe('helper-thread')
  })

  it('keeps mid-turn user bubbles across leading and continuing turns visible when collapsed and in chronological order when expanded', () => {
    const leadingWithGuidance: ConversationTurn = {
      ...asked,
      items: [
        asked.items[0],
        { id: 'c1', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'starting build', createdAt: '2026-06-10T11:00:02.000Z' },
        { id: 'g1', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text: 'check lint too', createdAt: '2026-06-10T11:00:04.000Z' },
        { id: 'c2', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'waiting for build', createdAt: '2026-06-10T11:00:06.000Z' }
      ]
    }
    const wokenWithGuidance: ConversationTurn = {
      ...woken,
      items: [
        woken.items[0],
        { id: 'c3', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'running lint', createdAt: '2026-06-10T11:05:04.000Z' },
        { id: 'g2', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text: 'keep summary short', createdAt: '2026-06-10T11:05:08.000Z' },
        { id: 'c4', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'wrapping up', createdAt: '2026-06-10T11:05:11.000Z' },
        woken.items[1]
      ]
    }

    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={wokenWithGuidance} leadingTurns={[leadingWithGuidance]} />
      </LocaleProvider>
    )

    const toggle = container.querySelector('button[aria-expanded]')!
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('starting build')).toBeNull()
    expect(screen.queryByText('waiting for build')).toBeNull()
    expect(screen.queryByText('running lint')).toBeNull()
    expect(screen.queryByText('wrapping up')).toBeNull()
    expect(screen.getByText('check lint too')).toBeInTheDocument()
    expect(screen.getByText('keep summary short')).toBeInTheDocument()
    expect(screen.getByText('the build passed')).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const ordered = [
      screen.getByText('starting build'),
      screen.getByText('check lint too'),
      screen.getByText('waiting for build'),
      screen.getByText('running lint'),
      screen.getByText('keep summary short'),
      screen.getByText('wrapping up'),
      screen.getByText('the build passed')
    ]
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(Boolean(ordered[i].compareDocumentPosition(ordered[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    }
  })

  it('merges tool runs across SendMessage mailbox continuations and subagent endings without splitting groups', () => {
    const makeTool = (id: string, toolName: 'EditFile' | 'Exec' | 'SendMessage', extra: Record<string, unknown> = {}) => ({
      id,
      type: 'toolCall' as const,
      status: 'completed' as const,
      toolCallId: `call-${id}`,
      toolName,
      success: true,
      result: 'ok',
      ...coreToolFields(toolName),
      ...extra
    })

    const t1: ConversationTurn = {
      id: 'turn-1',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:00:00.000Z',
      completedAt: '2026-06-10T11:00:10.000Z',
      items: [
        asked.items[0],
        makeTool('edit-1', 'EditFile', { arguments: { path: 'src/a.ts' } }),
        makeTool('send-1', 'SendMessage', { arguments: { target: '/root/alpha', message: 'check' } })
      ]
    }
    const t2: ConversationTurn = {
      id: 'turn-2',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:00:12.000Z',
      completedAt: '2026-06-10T11:00:20.000Z',
      items: [
        { id: 'mail-1', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagentMailbox', triggerLabel: 'alpha', triggerRefId: '/root/alpha' },
        makeTool('exec-1', 'Exec', { arguments: { command: 'npm test' } })
      ]
    }
    const t3: ConversationTurn = {
      id: 'turn-3',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:00:22.000Z',
      completedAt: '2026-06-10T11:00:35.000Z',
      items: [
        { id: 'end-1', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagent', triggerLabel: 'alpha', triggerStatus: 'completed', triggerRefId: '/root/alpha' },
        makeTool('exec-2', 'Exec', { arguments: { command: 'npm run lint' } }),
        { id: 'end-2', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', triggerKind: 'subagent', triggerLabel: 'beta', triggerStatus: 'completed', triggerRefId: '/root/beta' },
        { id: 'end-3', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', triggerKind: 'subagent', triggerLabel: 'alpha', triggerStatus: 'completed', triggerRefId: '/root/alpha' },
        makeTool('edit-2', 'EditFile', { arguments: { path: 'src/b.ts' } }),
        woken.items[1]
      ]
    }

    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={t3} leadingTurns={[t1, t2]} />
      </LocaleProvider>
    )

    fireEvent.click(container.querySelector('button[aria-expanded]')!)

    expect(screen.getAllByTestId('tool-run-stack')).toHaveLength(1)
    expect(screen.getByText('Edited files, ran commands, sent a message')).toBeInTheDocument()
    const endingRows = screen.getAllByTestId('subagent-ending-chips')
    expect(endingRows).toHaveLength(1)
    expect(endingRows[0]).toHaveTextContent('alpha and beta finished')
  })

  it('shows an opening background wake inline while running, then folds and reveals it with the process', () => {
    const failedWake: ConversationTurn['items'][number] = {
      id: 'failed-cmd',
      type: 'userMessage',
      status: 'completed',
      deliveryMode: 'queued',
      triggerKind: 'terminal',
      triggerLabel: 'npm test',
      triggerStatus: 'failed',
      triggerRefId: 'call-test'
    }
    const readTool: ConversationTurn['items'][number] = {
      id: 'read-1',
      type: 'toolCall',
      status: 'completed',
      toolCallId: 'call-read-1',
      toolName: 'ReadFile',
      arguments: { path: 'src/a.ts' },
      success: true,
      result: 'ok',
      ...coreToolFields('ReadFile')
    }
    const runningTurn: ConversationTurn = {
      id: 'turn-woken-running',
      threadId: 'thread-1',
      status: 'running',
      startedAt: '2026-06-10T11:05:00.000Z',
      items: [failedWake, readTool]
    }

    const { rerender } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={runningTurn} isRunning />
      </LocaleProvider>
    )

    expect(screen.getByRole('button', { name: 'Background command failed: npm test' }).closest('[inert]')).toBeNull()
    expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull()

    const completedTurn: ConversationTurn = {
      ...runningTurn,
      status: 'completed',
      completedAt: '2026-06-10T11:05:12.000Z',
      items: [
        failedWake,
        readTool,
        { id: 'final-1', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Fixed the test.' }
      ]
    }
    rerender(
      <LocaleProvider>
        <AgentResponseBlock turn={completedTurn} />
      </LocaleProvider>
    )

    const toggle = screen.getByRole('button', { name: /Worked for 12s · Background command failed: npm test/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Background command failed: npm test', hidden: true }).closest('[inert]')).not.toBeNull()
    expect(screen.getByText('Fixed the test.')).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Background command failed: npm test' }).closest('[inert]')).toBeNull()
  })

  it('keeps an opening background wake uncollapsed above a direct reply with no foldable work', () => {
    const { container } = render(
      <LocaleProvider>
        <AgentResponseBlock turn={woken} />
      </LocaleProvider>
    )

    expect(container.querySelectorAll('button[aria-expanded]')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Background command finished: npm run build' })).toBeInTheDocument()
    expect(screen.getByText('the build passed')).toBeInTheDocument()
  })

  it('does not re-render a completed turn when another turn updates activeItemId or unrelated itemDiffs', () => {
    const completedTurn: ConversationTurn = {
      id: 'turn-completed',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:00:00.000Z',
      completedAt: '2026-06-10T11:01:00.000Z',
      items: [
        asked.items[0],
        {
          id: 'tc-1',
          type: 'toolCall',
          status: 'completed',
          toolName: 'ReadFile',
          toolCallId: 'call-1',
          ...coreToolFields('ReadFile'),
          arguments: { path: 'src/a.ts' },
          result: 'ok',
          success: true,
          createdAt: '2026-06-10T11:00:01.000Z'
        },
        {
          id: 'tc-2',
          type: 'toolCall',
          status: 'completed',
          toolName: 'EditFile',
          toolCallId: 'call-2',
          ...coreToolFields('EditFile'),
          arguments: { path: 'src/b.ts' },
          result: 'ok',
          success: true,
          createdAt: '2026-06-10T11:00:02.000Z'
        },
        woken.items[1]
      ]
    }
    let renders = 0
    render(
      <LocaleProvider loadSettings={false}>
        <Profiler id="completed-turn" onRender={() => { renders += 1 }}>
          <AgentResponseBlock turn={completedTurn} />
        </Profiler>
      </LocaleProvider>
    )
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const initialRenders = renders

    act(() => {
      useConversationStore.setState({
        activeTurnId: 'turn-next',
        activeItemId: 'next-item-1',
        pendingUserInput: {
          bridgeId: 'b-1',
          threadId: 'thread-1',
          requestId: 'req-1',
          turnId: 'turn-next',
          isBlocking: true,
          questions: []
        },
        itemDiffs: new Map([['next-edit-1', {
          filePath: 'src/other.ts',
          additions: 2,
          deletions: 0,
          isNewFile: false,
          diffHunks: [],
          status: 'written'
        }]])
      })
    })

    expect(renders).toBe(initialRenders)
  })

  it('folds a completed turn whose only intermediate work is a mid-turn subagent ending', () => {
    const turn: ConversationTurn = {
      id: 'turn-subagent-ending',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-06-10T11:00:00.000Z',
      completedAt: '2026-06-10T11:01:00.000Z',
      items: [
        asked.items[0],
        {
          id: 'subagent-done',
          type: 'userMessage',
          status: 'completed',
          deliveryMode: 'guidance',
          triggerKind: 'subagent',
          triggerLabel: 'worker',
          triggerStatus: 'completed',
          triggerRefId: '/root/worker',
          createdAt: '2026-06-10T11:00:30.000Z'
        },
        woken.items[1]
      ]
    }
    render(
      <LocaleProvider loadSettings={false}>
        <AgentResponseBlock turn={turn} />
      </LocaleProvider>
    )

    const toggle = screen.getByRole('button', { expanded: false })
    expect(screen.queryByTestId('subagent-ending-chips')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(screen.getByTestId('subagent-ending-chips')).toBeInTheDocument()
  })

  it('settles a finished trailing tool row across streaming reasoning updates', () => {
    vi.useFakeTimers()
    try {
      const firstRead = {
        id: 'tc-first',
        type: 'toolCall' as const,
        status: 'completed' as const,
        toolName: 'ReadFile',
        toolCallId: 'call-first',
        ...coreToolFields('ReadFile'),
        arguments: { path: 'src/a.ts' },
        result: 'ok',
        success: true,
        createdAt: '2026-06-10T11:00:00.500Z'
      }
      const readCall = {
        id: 'tc-live',
        type: 'toolCall' as const,
        status: 'streaming' as const,
        toolName: 'ReadFile',
        toolCallId: 'call-live',
        ...coreToolFields('ReadFile'),
        arguments: { path: 'src/b.ts' },
        createdAt: '2026-06-10T11:00:01.000Z'
      }
      const runningTurn: ConversationTurn = {
        id: 'turn-live',
        threadId: 'thread-1',
        status: 'running',
        startedAt: '2026-06-10T11:00:00.000Z',
        items: [asked.items[0], firstRead, readCall]
      }
      const renderTurn = (turn: ConversationTurn, streamingReasoning = '') => (
        <LocaleProvider loadSettings={false}>
          <AgentResponseBlock
            turn={turn}
            isRunning
            activeItemIdOverride={turn.items.at(-1)?.id}
            streamingReasoning={streamingReasoning}
          />
        </LocaleProvider>
      )
      const view = render(renderTurn(runningTurn))
      expect(screen.getByRole('button', { name: /Reading/i })).toBeInTheDocument()

      act(() => { vi.advanceTimersByTime(1100) })

      const reasoning = {
        id: 'reason-live',
        type: 'reasoningContent' as const,
        status: 'streaming' as const,
        text: '',
        createdAt: '2026-06-10T11:00:02.000Z'
      }
      const settledTurn: ConversationTurn = {
        ...runningTurn,
        items: [
          asked.items[0],
          firstRead,
          { ...readCall, status: 'completed', result: 'ok', success: true },
          reasoning
        ]
      }
      view.rerender(renderTurn(settledTurn, 'step 1'))

      for (let i = 2; i <= 4; i++) {
        act(() => { vi.advanceTimersByTime(100) })
        const refreshed = { ...settledTurn, items: settledTurn.items.map((item) => ({ ...item })) }
        view.rerender(renderTurn(refreshed, `step ${i}`))
      }
      expect(screen.getByRole('button', { name: /Reading/i })).toBeInTheDocument()

      act(() => { vi.advanceTimersByTime(100) })
      expect(screen.getByRole('button', { name: /Explored files/i })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
