import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { SubagentDetail } from '../components/detail/SubagentDetail'
import { DetailPanel } from '../components/layout/DetailPanel'
import { SubAgentChips } from '../components/conversation/SubAgentChips'
import { TaskWakeLine } from '../components/conversation/ResponseLeadingTurn'
import { TurnActivitySummary } from '../components/conversation/TurnActivitySummary'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { useSubAgentTaskActivity } from '../stores/subAgentTaskActivity'
import { useSubAgentTranscriptStore } from '../stores/subAgentTranscriptStore'
import { useThreadStore } from '../stores/threadStore'
import { coreToolFields } from './testToolPresentation'
import { makeSubAgent } from './subAgentFixtures'

const parentId = 'parent-thread'
const childId = 'child-thread'

function runningSnapshot() {
  return {
    running: true,
    activeTurnId: 'turn-1',
    activeTurnStartedAt: '2026-06-10T11:00:00.000Z',
    waitingOnApproval: false,
    waitingOnPlanConfirmation: false
  }
}

function idleSnapshot() {
  return {
    running: false,
    waitingOnApproval: false,
    waitingOnPlanConfirmation: false
  }
}

beforeEach(() => {
  if (!HTMLElement.prototype.scrollTo) {
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: vi.fn(), configurable: true, writable: true })
  }
  useSubAgentStore.getState().reset()
  useSubAgentTranscriptStore.getState().reset()
  useThreadStore.getState().reset()
  useConversationStore.getState().reset()
  useDetailPanelStore.getState().reset()
  useConnectionStore.getState().reset()
  useConnectionStore.setState({ status: 'disconnected' })
})

afterEach(() => {
  cleanup()
  useSubAgentStore.getState().reset()
  useSubAgentTranscriptStore.getState().reset()
  useThreadStore.getState().reset()
  useConversationStore.getState().reset()
  useDetailPanelStore.getState().reset()
  useConnectionStore.getState().reset()
})

describe('subagent status transitions under React Compiler', () => {
  it('updates SubagentDetail when runtime transitions from running to idle with the same child object', () => {
    const child = makeSubAgent({ parentThreadId: parentId, childThreadId: childId, nickname: 'Scout', status: 'open' })
    useThreadStore.setState({ runtimeSnapshots: new Map([[childId, runningSnapshot()]]) })
    useSubAgentTranscriptStore.setState({
      transcripts: new Map([[childId, {
        threadId: childId,
        status: 'ready',
        turns: [],
        live: null,
        turnDiffs: new Map(),
        itemDiffs: new Map(),
        configuration: null,
        workspacePath: '',
        hasMore: false,
        loadingEarlier: false
      }]])
    })

    render(
      <LocaleProvider loadSettings={false}>
        <SubagentDetail child={child} onBack={vi.fn()} />
      </LocaleProvider>
    )
    expect(screen.queryByText("This subagent's chat couldn't be loaded.")).not.toBeInTheDocument()

    act(() => {
      useThreadStore.setState({ runtimeSnapshots: new Map([[childId, idleSnapshot()]]) })
    })
    expect(screen.getByText("This subagent's chat couldn't be loaded.")).toBeInTheDocument()
  })

  it('updates SubagentsTab, DetailPanel badge, and SubAgentChips when runtime transitions from running to idle', () => {
    const child = makeSubAgent({
      parentThreadId: parentId,
      childThreadId: childId,
      agentPath: '/root/scout',
      nickname: 'Scout',
      status: 'open'
    })
    useThreadStore.setState({
      activeThreadId: parentId,
      runtimeSnapshots: new Map([[childId, runningSnapshot()]])
    })
    useSubAgentStore.setState({
      childrenByParent: new Map([[parentId, [child]]]),
      discoveryByParent: new Map([[parentId, { status: 'ready', discovered: true }]])
    })
    useDetailPanelStore.setState({ currentThreadId: parentId })
    useDetailPanelStore.getState().setActiveDetailTab('subagents')

    const spawnItem = {
      id: 'spawn-1',
      type: 'toolCall' as const,
      status: 'completed' as const,
      toolName: 'SpawnAgent',
      toolCallId: 'call-spawn-1',
      ...coreToolFields('SpawnAgent'),
      arguments: { target: '/root/scout' },
      result: JSON.stringify({ agentPath: '/root/scout', childThreadId: childId, agentNickname: 'Scout' }),
      success: true,
      createdAt: '2026-06-10T11:00:00.000Z'
    }

    render(
      <LocaleProvider loadSettings={false}>
        <DetailPanel />
        <SubAgentChips items={[spawnItem]} parentThreadId={parentId} turnRunning={false} />
      </LocaleProvider>
    )

    expect(screen.getByRole('button', { name: /Stop Scout/i })).toBeInTheDocument()
    expect(screen.getByTestId('subagent-chips')).toHaveTextContent(/started working/i)
    expect(screen.getByRole('tab', { name: /Subagents/i })).toHaveTextContent('1')

    act(() => {
      useThreadStore.setState({ runtimeSnapshots: new Map([[childId, idleSnapshot()]]) })
    })

    expect(screen.queryByRole('button', { name: /Stop Scout/i })).not.toBeInTheDocument()
    expect(screen.getByTestId('subagent-chips')).toHaveTextContent(/finished/i)
    expect(screen.getByRole('tab', { name: /Subagents/i })).not.toHaveTextContent('1')
  })

  it('updates subagent wake labels when reconciliation clears without replacing child or wake', () => {
    const child = makeSubAgent({
      parentThreadId: parentId,
      childThreadId: childId,
      agentPath: '/root/scout',
      nickname: 'Scout',
      status: 'open'
    })
    useThreadStore.setState({
      activeThreadId: parentId,
      runtimeSnapshots: new Map([[childId, idleSnapshot()]])
    })
    useSubAgentStore.setState({
      childrenByParent: new Map([[parentId, [child]]]),
      discoveryByParent: new Map([[parentId, { status: 'ready', discovered: true }]])
    })
    useSubAgentTaskActivity.setState({
      tasksByThread: new Map(),
      reconcilingThreads: new Set([childId])
    })

    const wake = {
      kind: 'subagent' as const,
      label: 'Scout',
      status: 'completed',
      taskId: '/root/scout'
    }
    const notice = {
      id: 'wake-notice-1',
      type: 'userMessage' as const,
      status: 'completed' as const,
      deliveryMode: 'queued' as const,
      triggerKind: 'subagent' as const,
      triggerLabel: 'Scout',
      triggerStatus: 'completed',
      triggerRefId: '/root/scout'
    }

    render(
      <LocaleProvider loadSettings={false}>
        <TaskWakeLine threadId={parentId} wake={wake} notice={notice} />
        <TurnActivitySummary
          threadId={parentId}
          turnId="turn-wake"
          startedAt="2026-06-10T11:00:00.000Z"
          completedAt="2026-06-10T11:00:05.000Z"
          status="worked"
          collapsible
          taskWake={wake}
          renderBody={() => <div />}
        />
      </LocaleProvider>
    )

    expect(screen.queryByTestId('subagent-ending-chips')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Subagent finished: Scout/i })).not.toBeInTheDocument()

    act(() => {
      useSubAgentTaskActivity.setState({
        tasksByThread: new Map(),
        reconcilingThreads: new Set()
      })
    })

    expect(screen.getByTestId('subagent-ending-chips')).toHaveTextContent(/Scout/i)
    expect(screen.getByRole('button', { name: /Subagent finished: Scout/i })).toBeInTheDocument()
  })
})
