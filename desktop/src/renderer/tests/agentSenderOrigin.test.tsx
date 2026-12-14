import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { TranscriptTurn } from '../components/conversation/TranscriptTurn'
import { agentSenderThreadId } from '../components/conversation/useAgentSender'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { wireTurnToConversationTurn, type ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const CONDUCTOR = 'thread-conductor'

function forwardedTurn(origin: Record<string, unknown>): ConversationTurn {
  return wireTurnToConversationTurn({
    id: 'turn-follow-up',
    threadId: 'thread-followed',
    status: 'completed',
    startedAt: '2026-12-14T10:00:00.000Z',
    completedAt: '2026-12-14T10:01:00.000Z',
    ...origin,
    items: [
      { id: 'ask', type: 'userMessage', status: 'completed', text: 'Go ahead with the smaller fix.', createdAt: '2026-12-14T10:00:00.000Z' },
      { id: 'done', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Done.', createdAt: '2026-12-14T10:01:00.000Z' }
    ]
  })
}

function renderTurn(turn: ConversationTurn): void {
  render(
    <LocaleProvider>
      <TranscriptTurn threadId={turn.threadId} turn={turn} isLastTurn running={false} live={null} />
    </LocaleProvider>
  )
}

beforeEach(() => {
  installDesktopApiMock({ settings: { get: async () => ({ locale: 'en' }) } })
  useThreadStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
  useOwnedThreadsStore.getState().setRecords([{
    pluginId: 'conductor', key: 'conductor', space: CONDUCTOR, title: 'Conductor', threadId: CONDUCTOR,
    workspacePath: '/fixtures/conductor', fingerprint: ''
  }])
})

describe('messages an agent sent through a thread tool', () => {
  it('reads the sending chat from the Turn origin', () => {
    expect(agentSenderThreadId(forwardedTurn({ turnTrigger: 'agentSendMessage', parentThreadId: CONDUCTOR }))).toBe(CONDUCTOR)
    expect(agentSenderThreadId(forwardedTurn({ turnTrigger: 'user' }))).toBeNull()
    expect(agentSenderThreadId(forwardedTurn({ turnTrigger: 'nextStep', parentThreadId: CONDUCTOR }))).toBeNull()
  })

  it('names the sender from a cached secondary project', () => {
    useWorkspaceProjectsStore.setState({ projects: [{
      path: '/fixtures/source', name: 'Source', state: 'secondary', running: true, loaded: true,
      pinned: false, threadCount: 1, threads: [{ id: 'sender', displayName: 'Planning' }]
    }] })
    renderTurn(forwardedTurn({ turnTrigger: 'agentSendMessage', parentThreadId: 'sender' }))
    expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
  })

  it('marks a follow-up in a followed chat as sent from the conductor', () => {
    renderTurn(forwardedTurn({ turnTrigger: 'agentSendMessage', parentThreadId: CONDUCTOR }))
    expect(screen.getByRole('button', { name: 'Sent by DotCraft from another chat · From Conductor' })).toBeTruthy()
  })
})
