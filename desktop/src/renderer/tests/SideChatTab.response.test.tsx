import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SideChatTab } from '../components/sideChat/SideChatTab'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useSideChatStore, type SideChat } from '../stores/sideChatStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import type { ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/conversation/InputComposer', () => ({ InputComposer: () => null }))

const startedAt = '2026-12-06T10:00:00Z'
const completedAt = '2026-12-06T10:00:10Z'
const chat: SideChat = {
  key: 'followed-key',
  parentThreadId: 'conductor',
  threadId: 'followed-thread',
  tabId: '',
  label: 'Verify import',
  followed: { projectId: 'sample', projectName: 'Sample' },
  identityWorkspacePath: '/sample',
  cwd: undefined,
  executionWorkspaceOverride: undefined,
  createdAt: startedAt,
  status: 'ready',
  turns: [],
  live: null,
  unread: false,
  interruptingTurnId: null,
  pendingApprovals: [],
  pendingUserInput: null
}
const first: ConversationTurn = {
  id: 'first', threadId: 'followed-thread', status: 'completed', startedAt, completedAt,
  items: [
    { id: 'prompt', type: 'userMessage', status: 'completed', text: 'Verify the import.' },
    { id: 'initial-reply', type: 'agentMessage', status: 'completed', phase: 'final', text: 'The check is running.' }
  ]
}

async function renderFollowedChat(triggerKind: 'task:check' | 'terminal'): Promise<void> {
  const wake: ConversationTurn = {
    id: 'wake', threadId: first.threadId, status: 'completed',
    startedAt: '2026-12-06T10:01:00Z', completedAt: '2026-12-06T10:01:14Z',
    items: [
      { id: 'wake-notice', type: 'userMessage', status: 'completed', deliveryMode: 'queued',
        triggerKind, triggerStatus: 'completed', triggerLabel: 'Import check', triggerRefId: 'check-1' },
      { id: 'progress', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'Reading the log.' },
      { id: 'final-reply', type: 'agentMessage', status: 'completed', phase: 'final', text: 'The import passed.' }
    ]
  }
  const panel = useDetailPanelStore.getState()
  panel.onThreadSwitched(chat.parentThreadId)
  const tabId = panel.openSideChat({ threadId: chat.parentThreadId, sideChatKey: chat.key, label: chat.label })
  useSideChatStore.setState({ chats: new Map([[chat.key, { ...chat, tabId, turns: [first, wake] }]]) })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={tabId} /></LocaleProvider>) })
}

beforeEach(() => {
  installDesktopApiMock({ settings: { get: async () => ({ locale: 'en' }) } })
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: null })
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
})

it('reveals the earlier reply in the followed chat’s shared activity disclosure after a custom task wakes it', async () => {
  await renderFollowedChat('task:check')

  expect(screen.getByText('Verify the import.')).toBeVisible()
  expect(screen.getByText('The import passed.')).toBeVisible()
  expect(screen.queryByText('The check is running.')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { expanded: false }))

  expect(screen.getByText('The check is running.')).toBeVisible()
  expect(screen.getByText('Reading the log.')).toBeVisible()
})

it('keeps the previous reply outside the new disclosure after a background command wakes a settled turn', async () => {
  await renderFollowedChat('terminal')

  expect(screen.getByText('The check is running.')).toBeVisible()
  expect(screen.queryByText('Reading the log.')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { expanded: false }))

  expect(screen.getByText('Reading the log.')).toBeVisible()
  expect(screen.getByText('The check is running.')).toBeVisible()
})
