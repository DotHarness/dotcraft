import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SideChatTab } from '../components/sideChat/SideChatTab'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConductorPreviewStore } from '../stores/conductorPreviewStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useSideChatStore, type SideChat } from '../stores/sideChatStore'
import { registerThreadConnection, releaseThreadConnection } from '../stores/threadConnectionStore'
import { applyTranscriptEvent } from '../stores/subAgentTranscriptEvents'
import { useThreadStore } from '../stores/threadStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'
import { coreToolFields } from './testToolPresentation'

vi.mock('../components/conversation/InputComposer', () => ({ InputComposer: () => null }))

const startedAt = '2026-12-06T10:00:00Z'
const completedAt = '2026-12-06T10:00:10Z'
const chat: SideChat = {
  key: 'followed-key',
  parentThreadId: 'conductor',
  threadId: 'followed-thread',
  tabId: '',
  label: 'Verify import',
  followed: { projectId: 'sample' },
  identityWorkspacePath: '/sample',
  cwd: undefined,
  executionWorkspaceOverride: undefined,
  createdAt: startedAt,
  status: 'ready',
  turns: [],
  live: null,
  contextUsage: null,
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
  await renderTurns([first, wake])
}

async function renderTurns(turns: ConversationTurn[]): Promise<void> {
  const panel = useDetailPanelStore.getState()
  panel.onThreadSwitched(chat.parentThreadId)
  const tabId = panel.openSideChat({ threadId: chat.parentThreadId, sideChatKey: chat.key, label: chat.label })
  useSideChatStore.setState({ chats: new Map([[chat.key, { ...chat, tabId, turns }]]) })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={tabId} /></LocaleProvider>) })
}

beforeEach(() => {
  installDesktopApiMock({
    settings: { get: async () => ({ locale: 'en' }) },
    appServer: {
      sendRequestRaw: async (method) => method === 'automation/list' ? { automations: [] } : {},
      sendConnectionRequest: async (_key, method) => (method === 'automation/list' ? { automations: [] } : {}) as never
    }
  })
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: null })
  useThreadStore.setState({ activeThreadId: chat.parentThreadId })
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
})

it('identifies the sender of a live follow-up in the open tab', async () => {
  await renderTurns([first])
  const turn = {
    id: 'follow-up', threadId: chat.threadId, status: 'running', startedAt: completedAt,
    turnTrigger: 'agentSendMessage', parentThreadId: chat.parentThreadId
  }
  const running = applyTranscriptEvent({ turns: [first], live: null }, 'turn/started', { turn })!
  const next = applyTranscriptEvent(running, 'item/completed', {
    threadId: turn.threadId, turnId: turn.id,
    item: { id: 'follow-up-prompt', type: 'userMessage', status: 'completed', text: 'Run the check.', createdAt: completedAt }
  })!
  act(() => {
    const current = useSideChatStore.getState().chats.get(chat.key)!
    useSideChatStore.setState({ chats: new Map([[chat.key, { ...current, ...next }]]) })
  })
  expect(screen.getByRole('button', { name: /Sent by DotCraft from another chat/ })).toBeVisible()
})

it('opens the preview dialog on a file the followed chat created in its worktree and on one its reply links', async () => {
  const created: ConversationTurn = { ...first, items: [first.items[0]!, {
    id: 'write', type: 'toolCall', status: 'completed', toolName: 'WriteFile', ...coreToolFields('WriteFile'), toolCallId: 'write',
    structuredResult: { kind: 'fileChange', changes: [{
      path: 'page.html', kind: 'add', additions: 1, deletions: 0,
      diff: 'diff --git a/page.html b/page.html\nnew file mode 100644\n--- /dev/null\n+++ b/page.html\n@@ -0,0 +1 @@\n+hi\n'
    }] }
  }, { ...first.items[1]!, text: 'See [the notes](docs/notes.md).' }] }
  const panel = useDetailPanelStore.getState()
  panel.onThreadSwitched(chat.parentThreadId)
  const tabId = panel.openSideChat({ threadId: chat.parentThreadId, sideChatKey: chat.key, label: chat.label })
  useSideChatStore.setState({ chats: new Map([[chat.key, {
    ...chat, tabId, effectiveWorkspacePath: '/sample/.craft/worktrees/one', turns: [created]
  }]]) })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={tabId} /></LocaleProvider>) })

  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /page\.html/ })[0]!) })

  expect(useConductorPreviewStore.getState().preview).toMatchObject({
    parentThreadId: 'conductor',
    chat: { threadId: 'followed-thread', projectId: 'sample', workspacePath: '/sample' },
    page: { kind: 'file', path: '/sample/.craft/worktrees/one/page.html' }
  })

  await act(async () => { fireEvent.click(screen.getByText('the notes')) })

  expect(useConductorPreviewStore.getState().preview?.page).toMatchObject({
    kind: 'file', path: '/sample/.craft/worktrees/one/docs/notes.md'
  })
  act(() => useConductorPreviewStore.getState().close())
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

it('shows the to-do list a followed chat keeps on its own project connection', async () => {
  const source = { connectionKey: 'workspace-sample', connectionId: 'connection-sample' }
  let notify: (payload: unknown) => void = () => undefined
  const todos = (status: string) => [{ id: '1', content: 'Read the importer', status }]
  installDesktopApiMock({
    settings: { get: async () => ({ locale: 'en' }) },
    appServer: {
      sendRequestRaw: async () => { throw new Error('The foreground project does not have this chat.') },
      sendConnectionRequest: (async (key: string, method: string) => {
        if (key !== source.connectionKey) throw new Error('Wrong connection')
        return method === 'thread/read' ? { thread: { id: first.threadId, plan: { title: '', todos: todos('in_progress') } } } : {}
      }) as never,
      onNotificationRaw: (listener) => {
        const previous = notify
        notify = (payload) => { previous(payload); listener(payload as never) }
        return () => undefined
      }
    }
  })
  useConnectionStore.setState({ status: 'connected', connectionKey: 'conductor-home', connectionId: 'connection-home' })
  useWorkspaceProjectsStore.setState({ projects: [{
    kind: 'local', projectId: 'sample', path: '/sample', name: 'sample', state: 'secondary', ...source,
    running: true, loaded: true, threadCount: 1, threads: [], pinned: false
  }] })
  registerThreadConnection(first.threadId!, { ...source, threadId: first.threadId!, workspaceKey: '/sample', capabilities: null })
  const working: ConversationTurn = { ...first, status: 'running', completedAt: undefined, items: [first.items[0]!, {
    id: 'todo', type: 'toolCall', status: 'completed', toolName: 'TodoWrite', ...coreToolFields('TodoWrite'), toolCallId: 'todo', success: true
  }] }
  const panel = useDetailPanelStore.getState()
  panel.onThreadSwitched(chat.parentThreadId)
  const tabId = panel.openSideChat({ threadId: chat.parentThreadId, sideChatKey: chat.key, label: chat.label })
  useSideChatStore.setState({ chats: new Map([[chat.key, { ...chat, source, tabId, turns: [working] }]]) })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={tabId} /></LocaleProvider>) })

  expect(await screen.findByText('Read the importer')).toBeVisible()

  await act(async () => notify({
    ...source, method: 'plan/updated', foreground: false,
    params: { threadId: first.threadId, title: '', todos: [...todos('completed'), { id: '2', content: 'Run the check', status: 'in_progress' }] }
  }))
  expect(screen.getByText('Run the check')).toBeVisible()
  releaseThreadConnection(first.threadId!)
})

it('keeps the previous reply outside the new disclosure after a background command wakes a settled turn', async () => {
  await renderFollowedChat('terminal')

  expect(screen.getByText('The check is running.')).toBeVisible()
  expect(screen.queryByText('Reading the log.')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { expanded: false }))

  expect(screen.getByText('Reading the log.')).toBeVisible()
  expect(screen.getByText('The check is running.')).toBeVisible()
})
