import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { MessageStream } from '../components/conversation/MessageStream'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConversationStore } from '../stores/conversationStore'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useOwnedChannelStore } from '../stores/ownedChannelStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { wireTurnToConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const createdAt = '2026-01-01T00:00:00Z'
const chat: LinkedChatSummary = {
  threadId: 'worker', projectId: 'project', projectName: 'Project', workspacePath: 'X:\\project',
  title: 'Review', status: 'completed', createdAt, git: { worktreePath: 'X:\\checkout' }
}
const project: WorkspaceProjectSummary = {
  kind: 'local', projectId: chat.projectId, path: chat.workspacePath, name: chat.projectName,
  state: 'secondary', connectionKey: 'worker-key', connectionId: 'live', running: true,
  loaded: true, threadCount: 1, threads: [], pinned: false
}
const parent = {
  pluginId: 'conductor', key: 'space:demo', space: 'demo', title: 'Demo', threadId: 'parent',
  workspacePath: 'X:\\Chats', fingerprint: '', presentation: 'chat' as const,
  scope: { name: 'Demo', projectIds: [chat.projectId] }
}
const photo = '![Panel](X:/project/.craft/screenshots/panel.jpg)'

function mount() {
  return render(<LocaleProvider loadSettings={false}><MessageStream /></LocaleProvider>)
}

function openReply(text: string, reporter = chat.threadId) {
  useConversationStore.getState().setTurns([{
    id: 'turn', threadId: parent.threadId, status: 'completed', startedAt: createdAt,
    items: [{
      id: 'report', type: 'userMessage', status: 'completed', deliveryMode: 'queued',
      triggerKind: 'thread', triggerStatus: 'completed', triggerRefId: reporter
    }]
  }])
  useOwnedChannelStore.getState().setSnapshots([{
    threadId: parent.threadId, unreadCount: 0,
    messages: [{ id: 'reply', threadId: parent.threadId, turnId: 'turn', text, createdAt }]
  }])
  return mount()
}

beforeEach(() => {
  installDesktopApiMock({
    threadTasks: { linkedChats: async () => [chat] },
    workspace: { readImageAsDataUrl: async () => ({ dataUrl: 'data:image/png;base64,AA==' }) }
  })
  useOwnedThreadsStore.getState().setRecords([parent])
  useWorkspaceProjectsStore.setState({ projects: [project] })
  useConversationStore.getState().setWorkspacePath(parent.workspacePath)
  useThreadStore.setState({ activeThreadId: parent.threadId })
})

afterEach(() => {
  cleanup()
  useLinkedChatsStore.setState({ byParent: {} })
  useOwnedThreadsStore.getState().setRecords([])
  useOwnedChannelStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
  useThreadStore.getState().reset()
  useConversationStore.getState().reset()
})

it('shows admitted follow-ups once, without worker reports, live, settled and reopened', async () => {
  const { threadId, workspacePath } = parent
  const report = { triggerKind: 'thread', triggerStatus: 'completed', triggerRefId: chat.threadId }
  const input = (id: string, payload: Record<string, unknown>) => ({
    id, type: 'userMessage', status: 'completed', createdAt, payload: { deliveryMode: 'guidance', ...payload }
  })
  const turn = {
    id: 'turn', threadId, startedAt: createdAt, status: 'running',
    items: [input('wake', { ...report, deliveryMode: 'queued', text: 'Worker finished' })]
  }
  const incoming = [
    {
      id: 'reply', type: 'mcpToolCall', status: 'completed', createdAt,
      payload: {
        namespace: 'mcp__conductor_channel', server: 'conductor_channel', toolName: 'reply',
        callId: 'call', arguments: { text: 'Review complete' }, success: true
      }
    },
    input('image', { text: 'Check this panel', images: [{ path: workspacePath + '/panel.png' }] }),
    input('notice', { ...report, text: 'Another report' }),
    input('note', { text: 'Keep the spacing' })
  ]
  const completed = { ...turn, status: 'completed', items: [...turn.items, ...incoming] }
  const check = async () => {
    expect(screen.getByText('Review complete')).toBeInTheDocument()
    expect(screen.getByText('Check this panel')).toBeInTheDocument()
    expect(screen.getByText('Keep the spacing')).toBeInTheDocument()
    expect(screen.queryByText(/Worker finished|Another report/)).toBeNull()
    expect(await screen.findByRole('button', { name: 'View attached image 1' })).toBeInTheDocument()
  }

  const store = useConversationStore.getState()
  store.onTurnStarted(turn)
  const view = mount()
  act(() => {
    for (const item of incoming) {
      store.onItemStarted({ threadId, turnId: turn.id, item })
      store.onItemCompleted({ threadId, turnId: turn.id, item })
    }
  })
  await check()
  act(() => store.onTurnCompleted(completed))
  await check()
  view.unmount()
  store.reset()
  store.setWorkspacePath(workspacePath)
  store.setTurns([wireTurnToConversationTurn(completed)])
  mount()
  await check()
})

it('uses the reporting chat for absolute project and worktree images, including after reopening', async () => {
  const text = [photo, '![Build](X:/checkout/build.png)', '![Local](chart.png)', '![Escape](../project/panel.jpg)'].join('\n\n')
  const view = openReply(text)
  const image = await screen.findByRole('img', { name: 'Panel' })
  const src = image.getAttribute('src')!
  expect(Object.fromEntries(new URL(src).searchParams)).toEqual({
    workspaceImage: chat.workspacePath, connectionKey: 'worker-key', connectionId: 'live',
    threadId: chat.threadId, projectId: chat.projectId
  })
  expect(screen.getByRole('img', { name: 'Build' }).getAttribute('src')).toContain('threadId=worker')
  expect(new URL(screen.getByRole('img', { name: 'Local' }).getAttribute('src')!).pathname).toBe('/X%3A/Chats/chart.png')
  expect(screen.queryByRole('img', { name: 'Escape' })).toBeNull()
  fireEvent.click(image)
  expect(await within(await screen.findByRole('dialog')).findByRole('img')).toHaveAttribute('src', src)
  view.unmount()
  useLinkedChatsStore.setState({ byParent: {} })
  useWorkspaceProjectsStore.setState({ projects: [{ ...project, connectionId: 'reopened' }] })
  openReply(text)
  expect((await screen.findByRole('img', { name: 'Panel' })).getAttribute('src')).toContain('connectionId=reopened')
})

it('does not borrow access from a linked chat that did not report in the turn', () => {
  useLinkedChatsStore.getState().setLinkedChats(parent.threadId, [chat])
  openReply(photo, 'different-worker')
  expect(screen.queryByRole('img', { name: 'Panel' })).toBeNull()
})

it('withdraws the image when the connection, project scope or link becomes unavailable', async () => {
  openReply(photo)
  await screen.findByRole('img', { name: 'Panel' })
  const image = () => screen.queryByRole('img', { name: 'Panel' })
  for (const unavailable of [{ ...project, state: 'cold' as const }, { ...project, kind: 'remote' as const }]) {
    act(() => useWorkspaceProjectsStore.setState({ projects: [unavailable] }))
    expect(image()).toBeNull()
    act(() => useWorkspaceProjectsStore.setState({ projects: [project] }))
    expect(image()).not.toBeNull()
  }
  act(() => useOwnedThreadsStore.getState().setRecords([{ ...parent, scope: { name: 'Demo', projectIds: [] } }]))
  expect(image()).toBeNull()
  act(() => useOwnedThreadsStore.getState().setRecords([parent]))
  expect(image()).not.toBeNull()
  act(() => useLinkedChatsStore.getState().setLinkedChats(parent.threadId, []))
  expect(image()).toBeNull()
})
