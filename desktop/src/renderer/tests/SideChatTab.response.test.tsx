import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { disposeSummaryFeeds } from '../components/conversation/summary/store'
import { SideChatTab } from '../components/sideChat/SideChatTab'
import { LocaleProvider } from '../contexts/LocaleContext'
import * as autoScroll from '../hooks/useAutoScroll'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useConductorPreviewStore } from '../stores/conductorPreviewStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { revealSideChat, useSideChatStore, type SideChat } from '../stores/sideChatStore'
import { registerThreadConnection, releaseThreadConnection } from '../stores/threadConnectionStore'
import { applyTranscriptEvent } from '../stores/subAgentTranscriptEvents'
import { useThreadStore } from '../stores/threadStore'
import { useThreadTasksStore } from '../stores/threadTasksStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { wireItemToConversationItem, type ConversationTurn } from '../types/conversation'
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

function wrapUp(callId: string, blocked = false) {
  return {
    id: `item-${callId}`, type: 'dynamicToolCall', createdAt: startedAt, completedAt,
    payload: {
      callId, namespace: 'desktop_conversation', toolName: 'WrapUp',
      arguments: { recap: 'The import passed.', ask: 'Publish?', actions: [{ label: 'Publish' }, { label: 'Keep draft' }], blocked },
      success: true, structuredContent: { shown: true }
    }
  }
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

async function renderTurns(turns: ConversationTurn[], target = chat): Promise<void> {
  const panel = useDetailPanelStore.getState()
  panel.onThreadSwitched(target.parentThreadId)
  const tabId = panel.openSideChat({ threadId: target.parentThreadId, sideChatKey: target.key, label: target.label })
  useSideChatStore.setState({ chats: new Map([[target.key, { ...target, tabId, turns }]]) })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={tabId} /></LocaleProvider>) })
}

beforeEach(() => {
  disposeSummaryFeeds()
  installDesktopApiMock({
    settings: { get: async () => ({ locale: 'en' }) },
    threadTasks: { list: async (threadId) => ({ threadId, tasks: [] }) },
    appServer: {
      sendRequestRaw: async (method) => method === 'automation/list' ? { automations: [] } : {},
      sendConnectionRequest: async (_key, method) => (method === 'automation/list' ? { automations: [] } : {}) as never
    }
  })
  useThreadTasksStore.setState({ byThread: {} })
  useSideChatStore.getState().reset()
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: null })
  useThreadStore.setState({ activeThreadId: chat.parentThreadId, runtimeSnapshots: new Map() })
  useConversationStore.setState({ turns: [] })
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
})

it('answers a live blocked WrapUp without a final reply on the followed connection, leaving the draft intact', async () => {
  const source = { connectionKey: 'workspace-sample', connectionId: 'connection-sample' }
  const threadId = first.threadId
  let report: (method: string, params: unknown) => void
  const sendConnectionRequest = vi.fn(async (_key: string, method: string) => {
    if (method === 'thread/resume') return {
      thread: { id: threadId }, currentState: {},
      initialTurnsPage: { data: [{ ...first, items: [...first.items, wrapUp('previous')] }] }
    }
    return {}
  })
  installDesktopApiMock({
    appServer: {
      sendConnectionRequest: sendConnectionRequest as never,
      onNotification: (listener) => {
        report = (method, params) => listener({ ...source, foreground: false, method, params } as never)
        return () => {}
      }
    },
    threadTasks: { list: async () => ({ threadId, tasks: [] }) }
  })
  useConnectionStore.setState({ status: 'connected', connectionKey: 'conductor-home', connectionId: 'connection-home' })
  useWorkspaceProjectsStore.setState({ projects: [{
    kind: 'local', projectId: 'sample', path: '/sample', name: 'sample', state: 'secondary', ...source,
    running: true, loaded: true, threadCount: 1, threads: [], pinned: false
  }] })
  useDetailPanelStore.getState().onThreadSwitched(chat.parentThreadId)
  await useSideChatStore.getState().showFollowed(chat.parentThreadId, {
    threadId, projectId: 'sample', projectName: 'sample', workspacePath: '/sample',
    title: chat.label, status: 'completed', createdAt: startedAt
  })
  const opened = [...useSideChatStore.getState().chats.values()][0]!
  const drafts = useComposerDraftStore.getState()
  drafts.saveDraft(opened.key, { text: 'Unsent', segments: [], images: [], files: [] })
  await act(async () => { render(<LocaleProvider><SideChatTab tabId={opened.tabId} /></LocaleProvider>) })
  expect(screen.getByRole('group', { name: 'Publish?' })).toBeVisible()

  const turn = { id: 'latest', threadId, startedAt: completedAt }
  const item = wrapUp('latest-call', true)
  await act(async () => {
    report('turn/started', { turn })
    report('item/started', { threadId, turnId: turn.id, item: {
      id: item.id, type: item.type, createdAt: item.createdAt, status: 'started',
      payload: { callId: item.payload.callId, namespace: item.payload.namespace, toolName: item.payload.toolName, arguments: item.payload.arguments }
    } })
    report('item/completed', { threadId, turnId: turn.id, item })
  })
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
  await act(async () => report('turn/completed', { turn: { ...turn, completedAt } }))
  const box = screen.getByRole('group', { name: 'Publish?' })
  expect(within(box).queryByRole('button', { name: 'Close' })).toBeNull()
  await act(async () => { fireEvent.click(within(box).getByRole('button', { name: 'Keep draft' })) })
  expect(sendConnectionRequest).toHaveBeenCalledWith(source.connectionKey, 'turn/start', expect.objectContaining({
    threadId, turnTrigger: 'nextStep', input: [{ type: 'text', text: 'Keep draft' }]
  }), undefined, expect.objectContaining({ connectionId: source.connectionId }))
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
  expect(drafts.getDraft(opened.key)?.text).toBe('Unsent')
})

it('reveals a blocked question when the already open chat receives a new focus request', async () => {
  const jumpToBottom = vi.fn()
  const useScroll = autoScroll.useAutoScroll
  const scroll = vi.spyOn(autoScroll, 'useAutoScroll').mockImplementation((...args) => ({ ...useScroll(...args), jumpToBottom }))
  try {
    await renderTurns([{ ...first, items: [wireItemToConversationItem(wrapUp('blocked', true))] }])
    act(() => revealSideChat(useSideChatStore.getState().chats.get(chat.key)!))
    expect(jumpToBottom).toHaveBeenCalledTimes(1)
  } finally {
    scroll.mockRestore()
  }
})

it('dismisses only the followed chat’s optional question using its tool call ID', async () => {
  const dismissQuestion = vi.fn(async ({ threadId, callId }: { threadId: string; callId: string }) => {
    useThreadTasksStore.getState().apply({ threadId, tasks: [], dismissedQuestionCallIds: [callId] })
    return { ok: true }
  })
  installDesktopApiMock({ threadTasks: { dismissQuestion, list: async (threadId) => ({ threadId, tasks: [] }) } })
  await renderTurns([{ ...first, items: [wireItemToConversationItem(wrapUp('optional'))] }])
  const box = screen.getByRole('group', { name: 'Publish?' })
  await act(async () => { fireEvent.click(within(box).getByRole('button', { name: 'Close' })) })
  expect(dismissQuestion).toHaveBeenCalledWith({ threadId: first.threadId, callId: 'optional' })
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
})

it('does not borrow a matching conductor turn’s question while the followed chat has background work', async () => {
  useConversationStore.setState({ turns: [{
    ...first, threadId: chat.parentThreadId, items: [wireItemToConversationItem(wrapUp('parent'))]
  }] })
  useThreadStore.getState().applyRuntimeSnapshot(first.threadId, { hasBackgroundWork: true }, { isDesktopOrigin: false })
  await renderTurns([first])
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
})

it.each([false, true])('offers only the latest followed reply’s question with background work: %s', async (hasBackgroundWork) => {
  const previous = { ...first, items: [...first.items, wireItemToConversationItem(wrapUp('previous'))] }
  const latest: ConversationTurn = {
    ...first, id: 'latest', items: [
      { ...first.items[0]!, id: 'next-prompt', text: 'Did the check finish?' },
      wireItemToConversationItem(wrapUp('latest')),
      { ...first.items[1]!, id: 'next-reply', text: 'The check passed.' }
    ]
  }
  useThreadStore.getState().applyRuntimeSnapshot(first.threadId, { hasBackgroundWork }, { isDesktopOrigin: false })
  await renderTurns([previous, latest])
  expect(screen.getByRole('group', { name: 'Publish?' })).toBeVisible()

  act(() => useThreadTasksStore.getState().apply({ threadId: first.threadId, tasks: [], dismissedQuestionCallIds: ['latest'] }))
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
})

it('does not offer WrapUp in an ordinary side chat', async () => {
  await renderTurns([{ ...first, items: [...first.items, wireItemToConversationItem(wrapUp('regular'))] }], { ...chat, followed: undefined })
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()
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
  await act(async () => {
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
  }, wireItemToConversationItem(wrapUp('with-files')), { ...first.items[1]!, text: 'See [the notes](docs/notes.md).' }] }
  await renderTurns([created], { ...chat, effectiveWorkspacePath: '/sample/.craft/worktrees/one' })

  expect(screen.getByRole('group', { name: 'Publish?' })).toBeVisible()
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /page\.html/ })[0]!) })
  expect(screen.queryByRole('group', { name: 'Publish?' })).toBeNull()

  expect(useConductorPreviewStore.getState().preview).toMatchObject({
    parentThreadId: 'conductor',
    chat: { threadId: 'followed-thread', projectId: 'sample', workspacePath: '/sample' },
    page: { kind: 'file', path: '/sample/.craft/worktrees/one/page.html' }
  })

  await act(async () => { fireEvent.click(screen.getByText('the notes')) })

  expect(useConductorPreviewStore.getState().preview?.page).toMatchObject({
    kind: 'file', path: '/sample/.craft/worktrees/one/docs/notes.md'
  })
  await act(async () => useConductorPreviewStore.getState().close())
  expect(screen.getByRole('group', { name: 'Publish?' })).toBeVisible()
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
