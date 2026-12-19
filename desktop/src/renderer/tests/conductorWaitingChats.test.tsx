import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { ChatTranscript } from '../components/conversation/ChatTranscript'
import { ThreadStatusIndicator } from '../components/sidebar/ThreadStatusIndicator'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useSideChatStore, type SideChat } from '../stores/sideChatStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

const parent = 'space'
const chat: LinkedChatSummary = {
  threadId: 'child', projectId: 'project', projectName: 'Project', workspacePath: '/project',
  title: 'Check import', createdAt: '2026-12-19T10:00:00Z', status: 'waitingForInput',
  waitingFor: 'question', detail: 'Try another file?'
}

function mount(chats: LinkedChatSummary[]) {
  installDesktopApiMock({
    threadTasks: {
      linkedChats: async () => chats,
      list: async (threadId) => ({ threadId, tasks: [] })
    }
  })
  render(
    <LocaleProvider loadSettings={false}>
      <ThreadStatusIndicator threadId={parent} active={false} includeLinkedChats />
      <ChatTranscript
        turns={[{ id: 'turn', threadId: parent, status: 'completed', startedAt: chat.createdAt, items: [] }]}
        channelMessages={[]} hiddenTurnIds={new Set()} gapIdBeforeTurn={new Map()} historyComplete
        activeTurnId={null} working={false} waitingForAnswer={false} streamingReasoning=""
      />
    </LocaleProvider>
  )
}

beforeEach(() => {
  useDetailPanelStore.getState().onThreadSwitched(parent)
  useWorkspaceProjectsStore.setState({ projects: [{
    kind: 'local', projectId: chat.projectId, path: chat.workspacePath, name: chat.projectName,
    state: 'secondary', connectionKey: 'source', connectionId: 'conn', running: true,
    loaded: true, threadCount: 1, threads: [], pinned: false
  }] })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useLinkedChatsStore.setState({ byParent: {} })
  useSideChatStore.setState({ chats: new Map() })
  useDetailPanelStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
  useUIStore.setState({ responsiveLayout: 'full' })
})

it('opens the original chat for a blocking ending without attaching it as an approval', async () => {
  const show = vi.spyOn(useSideChatStore.getState(), 'showFollowed').mockResolvedValue(true)
  const watch = vi.spyOn(useSideChatStore.getState(), 'watchFollowed').mockResolvedValue(true)
  mount([chat])
  fireEvent.click(await screen.findByRole('button', { name: 'Open chat Check import' }))
  expect(show).toHaveBeenCalledWith(parent, chat)
  expect(watch).not.toHaveBeenCalled()
  expect(screen.getByText('Needs input')).toBeVisible()
  act(() => useLinkedChatsStore.getState().setLinkedChats(parent, [{ ...chat, status: 'completed', waitingFor: undefined }]))
  expect(screen.queryByRole('button', { name: 'Open chat Check import' })).toBeNull()
  expect(screen.queryByText('Needs input')).toBeNull()
})

it('offers the approval in the conductor only while the child tab is not visible', async () => {
  const panel = useDetailPanelStore.getState()
  const tabId = panel.openSideChat({ threadId: parent, sideChatKey: 'side', label: chat.title })
  const side: SideChat = {
    tabId, key: 'side', parentThreadId: parent, threadId: chat.threadId, followed: { projectId: chat.projectId },
    label: chat.title, createdAt: chat.createdAt, identityWorkspacePath: chat.workspacePath, cwd: undefined,
    executionWorkspaceOverride: undefined, status: 'ready', turns: [], live: null, contextUsage: null,
    interruptingTurnId: null, unread: false, pendingUserInput: null,
    pendingApprovals: [{
      bridgeId: 'approval', threadId: chat.threadId, turnId: 'turn', requestId: 'r', itemId: 'item',
      locallySubmittedDecision: null, approvalType: 'shell', operation: 'npm test', target: '/project', reason: 'Check import'
    }]
  }
  useSideChatStore.setState({ chats: new Map([[side.key, side]]) })
  mount([{ ...chat, waitingFor: 'approval' }])
  expect(await screen.findByTestId('relay-approval')).toBeVisible()
  expect(screen.getByText('Needs approval')).toBeVisible()
  act(() => panel.setActiveViewerTab(tabId))
  expect(screen.queryByTestId('relay-approval')).toBeNull()
  act(() => useUIStore.setState({ responsiveLayout: 'no-detail' }))
  expect(screen.getByTestId('relay-approval')).toBeVisible()
  act(() => useUIStore.setState({ responsiveLayout: 'full' }))
  expect(screen.queryByTestId('relay-approval')).toBeNull()
  act(() => panel.setDetailPanelVisible(false))
  expect(screen.getByTestId('relay-approval')).toBeVisible()
})
