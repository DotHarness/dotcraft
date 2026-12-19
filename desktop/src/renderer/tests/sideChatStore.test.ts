import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnectionStore } from '../stores/connectionStore'
import { useComposerContextStore } from '../stores/composerContextStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { sideChatsOf, useSideChatStore } from '../stores/sideChatStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { parseSideSlashCommand, withoutSideCommand } from '../utils/sideChat'

type Notify = (payload: { method: string; params: unknown }) => void

const USAGE = {
  tokens: 40_000, contextWindow: 200_000, autoCompactThreshold: 180_000,
  warningThreshold: 160_000, errorThreshold: 190_000, percentLeft: 0.8
}

let notify: Notify | null = null
let sendRequest: ReturnType<typeof vi.fn>
let sendConnectionRequest: ReturnType<typeof vi.fn>
let sendServerResponse: ReturnType<typeof vi.fn>

function emit(method: string, params: Record<string, unknown>): void {
  notify?.({ method, params })
}

async function openSideChat(prompt?: string): Promise<string> {
  const key = await useSideChatStore.getState().open('parent', {
    label: (ordinal) => `Side chat ${ordinal}`,
    ...(prompt ? { prompt: { text: prompt } } : {})
  })
  if (!key) throw new Error('side chat did not open')
  return key
}

function chat(key: string) {
  const value = useSideChatStore.getState().chats.get(key)
  if (!value) throw new Error('missing side chat')
  return value
}

beforeEach(() => {
  sendRequest = vi.fn(async (method: string) => {
    if (method === 'thread/fork') return { thread: { id: 'side-1' } }
    if (method === 'thread/resume') return { thread: { id: 'side-1', queuedInputs: [] }, currentState: {} }
    if (method === 'turn/start') return { turn: { id: 'turn-1' } }
    return {}
  })
  sendServerResponse = vi.fn(async () => {})
  sendConnectionRequest = vi.fn(async (_key: string, method: string, params: unknown, _timeout?: number,
    options?: { onResponse?: (result: unknown) => void }) => {
    const result = await sendRequest(method, params)
    options?.onResponse?.(result)
    return result
  })
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
    api: {
      appServer: {
        sendRequest,
        sendConnectionRequest,
        getConnectionKey: async () => 'workspace-a',
        sendServerResponse,
        onNotification: (callback: Notify) => {
          notify = callback
          return () => {}
        }
      }
    }
  })
  useSideChatStore.getState().reset()
  useThreadStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: 'parent' })
  useConnectionStore.setState({ status: 'connected' })
})

afterEach(() => {
  useSideChatStore.getState().reset()
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: null })
  useWorkspaceProjectsStore.getState().reset()
  vi.unstubAllGlobals()
})

describe('side chats', () => {
  it('forks the whole thread, sends the first question, and keeps following its own events in the background', async () => {
    const key = await openSideChat('Where is Retry called?')

    expect(sendRequest).toHaveBeenCalledWith('thread/fork', { threadId: 'parent', sideChat: true })
    const turnStart = sendRequest.mock.calls.find(([method]) => method === 'turn/start')?.[1] as Record<string, unknown>
    expect(turnStart).toMatchObject({ threadId: 'side-1', input: [{ type: 'text', text: 'Where is Retry called?' }] })
    const tab = useDetailPanelStore.getState().getThreadState('parent').tabs[0]
    expect(tab).toMatchObject({ kind: 'sideChat', sideChatKey: key, label: 'Side chat 1' })

    emit('turn/started', { turn: { id: 'turn-1', threadId: 'side-1', status: 'running' } })
    emit('item/completed', {
      threadId: 'side-1',
      turnId: 'turn-1',
      item: {
        id: 'user-1',
        type: 'userMessage',
        status: 'completed',
        createdAt: '2026-10-15T00:00:00.000Z',
        clientUserMessageId: turnStart.clientUserMessageId,
        payload: { text: 'Where is Retry called?' }
      }
    })
    emit('item/completed', {
      threadId: 'parent',
      turnId: 'main-turn',
      item: { id: 'main-item', type: 'agentMessage', status: 'completed', createdAt: '2026-10-15T00:00:01.000Z', payload: { text: 'main' } }
    })
    emit('item/completed', {
      threadId: 'side-1',
      turnId: 'turn-1',
      item: { id: 'agent-1', type: 'agentMessage', status: 'completed', createdAt: '2026-10-15T00:00:02.000Z', payload: { text: 'From Send.' } }
    })
    useDetailPanelStore.getState().onThreadSwitched('another-thread')
    emit('turn/completed', { turn: { id: 'turn-1', threadId: 'side-1', status: 'completed' } })

    const { turns, unread } = chat(key)
    expect(turns.map((turn) => [turn.id, turn.status, turn.items.map((item) => item.id)])).toEqual([
      ['turn-1', 'completed', ['user-1', 'agent-1']]
    ])
    expect(unread).toBe(true)
  })

  it('follows primary promotion and later folder edits without following a different foreground project', async () => {
    useThreadStore.setState({ threadList: [{
      id: 'parent', workspacePath: 'X:/app', effectiveWorkspacePath: 'X:/worktree',
      displayName: null, status: 'active', originChannel: 'dotcraft-desktop',
      createdAt: '2026-11-06T00:00:00Z', lastActiveAt: '2026-11-06T00:00:00Z'
    }] })
    const project = {
      kind: 'local' as const, path: 'X:/app', name: 'app', state: 'foreground' as const,
      running: true, loaded: true, threadCount: 1, threads: [], pinned: false,
      secondaryFolders: ['X:/shared']
    }
    const other = { ...project, path: 'X:/other', secondaryFolders: ['X:/app'] }
    useWorkspaceProjectsStore.setState({ projects: [other, project] })
    const key = await openSideChat('Check the shared code.')

    expect(sendRequest).toHaveBeenCalledWith('thread/fork', {
      threadId: 'parent', sideChat: true, runtimeWorkspaceRoots: ['X:/app', 'X:/shared']
    })
    expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      runtimeWorkspaceRoots: ['X:/app', 'X:/shared']
    }))
    emit('turn/completed', { turn: { id: 'turn-1', threadId: 'side-1', status: 'completed' } })

    useThreadStore.setState({ activeThread: null, threadList: [] })
    useWorkspaceProjectsStore.setState({
      foregroundProjectId: 'X:/other', projects: [other, {
        ...project, primaryFolder: 'X:/lib', secondaryFolders: ['X:/app', 'X:/private']
      }]
    })
    await useSideChatStore.getState().send(key, {
      text: 'Check again.'
    })
    expect(sendConnectionRequest).toHaveBeenLastCalledWith('workspace-a', 'turn/start', expect.objectContaining({
      threadId: 'side-1', runtimeWorkspaceRoots: ['X:/lib', 'X:/app', 'X:/private']
    }), undefined, expect.objectContaining({ attachmentOwner: `sidechat:${key}` }))
    expect(sendRequest.mock.calls.at(-1)![1]).not.toHaveProperty('cwd')
    emit('turn/completed', { turn: { id: 'turn-2', threadId: 'side-1', status: 'completed' } })

    useWorkspaceProjectsStore.setState({ projects: [{
      ...project, primaryFolder: 'X:/lib', secondaryFolders: ['X:/new-shared']
    }] })
    await useSideChatStore.getState().send(key, {
      text: 'Use the new folders.'
    })
    expect(sendRequest).toHaveBeenLastCalledWith('turn/start', expect.objectContaining({
      runtimeWorkspaceRoots: ['X:/lib', 'X:/new-shared'], cwd: 'X:/lib'
    }))
    emit('turn/completed', { turn: { id: 'turn-3', threadId: 'side-1', status: 'completed' } })

    useWorkspaceProjectsStore.setState({ projects: [{
      ...project, primaryFolder: 'X:/new-shared', secondaryFolders: ['X:/lib']
    }] })
    await useSideChatStore.getState().send(key, {
      text: 'Keep working here.'
    })
    expect(sendRequest).toHaveBeenLastCalledWith('turn/start', expect.objectContaining({
      runtimeWorkspaceRoots: ['X:/new-shared', 'X:/lib']
    }))
    expect(sendRequest.mock.calls.at(-1)![1]).not.toHaveProperty('cwd')
  })

  it('retains an inherited worktree execution root when its nested source is replaced by an ancestor', async () => {
    useThreadStore.setState({ activeThread: {
      id: 'parent', workspacePath: 'X:/repo/sub', effectiveWorkspacePath: 'X:/worktree',
      userId: 'local', metadata: {}, turns: [], displayName: null, status: 'active',
      originChannel: 'dotcraft-desktop', createdAt: '2026-11-06T00:00:00Z', lastActiveAt: '2026-11-06T00:00:00Z',
      configuration: { cwd: 'X:/repo/sub', executionWorkspaceOverride: 'X:/worktree' }
    } })
    const project = {
      kind: 'local' as const, path: 'X:/repo/sub', name: 'sample', state: 'foreground' as const,
      running: true, loaded: true, threadCount: 1, threads: [], pinned: false
    }
    useWorkspaceProjectsStore.setState({ projects: [project] })
    const key = await openSideChat('Inspect this checkout.')
    emit('turn/completed', { turn: { id: 'turn-1', threadId: 'side-1', status: 'completed' } })
    useThreadStore.setState({ activeThread: null, threadList: [] })
    useWorkspaceProjectsStore.setState({ projects: [{ ...project, primaryFolder: 'X:/repo' }] })

    await useSideChatStore.getState().send(key, {
      text: 'Continue in the worktree.'
    })

    expect(sendRequest).toHaveBeenLastCalledWith('turn/start', expect.objectContaining({
      threadId: 'side-1', runtimeWorkspaceRoots: ['X:/repo'], cwd: 'X:/repo'
    }))
    expect(chat(key).cwd).toBe('X:/repo')
  })

  it('guides the running side chat turn instead of starting another one', async () => {
    const key = await openSideChat('Where is Retry called?')
    emit('turn/started', { turn: { id: 'turn-1', threadId: 'side-1', status: 'running' } })

    await useSideChatStore.getState().send(key, {
      text: 'Only check the uploader.'
    })

    expect(sendRequest).toHaveBeenCalledWith('turn/steer', expect.objectContaining({
      threadId: 'side-1',
      expectedTurnId: 'turn-1',
      input: [{ type: 'text', text: 'Only check the uploader.' }]
    }))
    expect(sendRequest.mock.calls.filter(([method]) => method === 'turn/start')).toHaveLength(1)
  })

  it('keeps side chat approvals out of the main conversation and answers them', async () => {
    const key = await openSideChat()

    const handled = useSideChatStore.getState().handleServerRequest('item/approval/request', 'bridge-1', {
      threadId: 'side-1', turnId: 'turn-1', requestId: 'request-1', approvalType: 'shell', operation: 'run', target: 'git status'
    })
    const mainHandled = useSideChatStore.getState().handleServerRequest('item/approval/request', 'bridge-2', {
      threadId: 'parent', turnId: 'main-turn', requestId: 'request-2'
    })

    expect(handled).toBe(true)
    expect(mainHandled).toBe(false)
    expect(chat(key).pendingApprovals.map((approval) => approval.requestId)).toEqual(['request-1'])

    await useSideChatStore.getState().respondToApproval(key, 'bridge-1', 'accept')

    expect(sendServerResponse).toHaveBeenCalledWith('bridge-1', { decision: 'accept' })
    expect(chat(key).pendingApprovals).toEqual([])
  })

  it('keeps the side chat when its tab closes and only unsubscribes when released', async () => {
    const key = await openSideChat()
    useSideChatStore.getState().handleServerRequest('item/approval/request', 'bridge-1', {
      threadId: 'side-1', turnId: 'turn-1', requestId: 'request-1'
    })

    useDetailPanelStore.getState().closeTab('parent', chat(key).tabId)

    expect(chat(key).pendingApprovals).toHaveLength(1)
    useSideChatStore.getState().release(key)

    expect(useSideChatStore.getState().chats.has(key)).toBe(false)
    expect(sendServerResponse).toHaveBeenCalledWith('bridge-1', { decision: 'cancel' })
    await vi.waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/unsubscribe', { threadId: 'side-1' }))
    expect(sendRequest).not.toHaveBeenCalledWith('thread/delete', expect.anything())
  })

  it('reopens a saved side chat with only the turns after its fork boundary', async () => {
    const turn = (id: string, items: unknown[] = []) => ({ id, threadId: 'side-1', status: 'completed', items })
    sendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/resume') return {
        thread: { id: 'side-1', queuedInputs: [{ id: 'waiting', threadId: 'side-1', status: 'queued' }], runtime: { queuePaused: true } },
        currentState: {},
        initialTurnsPage: {
          data: [
            turn('own-2'),
            turn('own-1'),
            turn('copied-2', [{ id: 'notice', type: 'systemNotice', payload: { kind: 'forked' } }]),
            turn('copied-1')
          ]
        }
      }
      return {}
    })

    await useSideChatStore.getState().show('parent', 'side-1', 'Side chat')

    const [opened] = useSideChatStore.getState().chats.values()
    expect(opened.turns.map((entry) => entry.id)).toEqual(['own-1', 'own-2'])
    expect(opened.queuePaused).toBe(true)
    expect(opened.queuedInputs?.map((item) => item.id)).toEqual(['waiting'])
    emit('thread/queue/updated', { threadId: 'side-1', queuedInputs: [] })
    expect(chat(opened.key).queuedInputs).toEqual([])
    expect(useDetailPanelStore.getState().getThreadState('parent').tabs.map((tab) => tab.id)).toContain(opened.tabId)
  })

  it('archives a side chat, closes its tab, and drops it from the parent list', async () => {
    useThreadStore.setState({ threadList: [{ id: 'parent', workspacePath: '/workspace-a' }] as never })
    sendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/fork') return { thread: { id: 'side-1' } }
      if (method === 'thread/list') return { data: [{ id: 'side-1', displayName: null, createdAt: '2026-12-01T00:00:00Z' }] }
      return {}
    })
    const key = await openSideChat()
    await useSideChatStore.getState().discover('parent')
    expect(sendRequest.mock.calls).toContainEqual(['thread/list', expect.objectContaining({ attachedToThreadId: 'parent' }), undefined, undefined])

    await useSideChatStore.getState().archive('parent', 'side-1')

    expect(sendRequest.mock.calls).toContainEqual(['thread/archive', { threadId: 'side-1' }, undefined, undefined])
    expect(useSideChatStore.getState().chats.has(key)).toBe(false)
    expect(useSideChatStore.getState().attached.get('parent')).toEqual([])
    expect(useDetailPanelStore.getState().getThreadState('parent').tabs).toEqual([])
  })

  it('keeps using the connection it was opened on after the workspace switches', async () => {
    const key = await openSideChat('Where is Retry called?')

    useDetailPanelStore.getState().onWorkspaceSwitched('/workspace-b')

    expect(sendConnectionRequest).toHaveBeenCalledWith('workspace-a', 'thread/fork', expect.anything(), undefined, expect.objectContaining({ attachmentOwner: `sidechat:${key}` }))
    expect(sendConnectionRequest).toHaveBeenCalledWith('workspace-a', 'turn/start', expect.anything(), undefined, expect.objectContaining({ attachmentOwner: `sidechat:${key}` }))
    useSideChatStore.getState().release(key)
    await vi.waitFor(() =>
      expect(sendConnectionRequest).toHaveBeenCalledWith('workspace-a', 'thread/unsubscribe', { threadId: 'side-1' }, undefined, expect.objectContaining({ attachmentOwner: `sidechat:${key}` })))
  })

  it('resumes a side chat when its project becomes active again', async () => {
    useConnectionStore.setState({ connectionKey: 'workspace-a', connectionId: 'connection-a' })
    const key = await openSideChat()
    sendRequest.mockClear()

    useConnectionStore.setState({ connectionKey: 'workspace-b', connectionId: 'connection-b' })
    expect(sendRequest).not.toHaveBeenCalledWith('thread/resume', expect.anything())
    useConnectionStore.setState({ connectionKey: 'workspace-a', connectionId: 'connection-a' })

    await vi.waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/resume', expect.objectContaining({ threadId: 'side-1' })))
    await vi.waitFor(() => expect(chat(key).status).toBe('ready'))
  })

  it('closes the tab when the server deletes the side chat', async () => {
    const key = await openSideChat()

    emit('thread/deleted', { threadId: 'side-1' })

    expect(useSideChatStore.getState().chats.has(key)).toBe(false)
    expect(useDetailPanelStore.getState().getThreadState('parent').tabs).toEqual([])
  })

  it('expires open side chats when the connection is lost', async () => {
    const key = await openSideChat()

    useConnectionStore.setState({ status: 'disconnected' })

    expect(chat(key).status).toBe('expired')
  })

  it('shows a followed chat on its own project connection and keeps it through background updates', async () => {
    useWorkspaceProjectsStore.setState({ projects: [{
      kind: 'local', projectId: 'project-b', path: 'X:/b', name: 'b', state: 'secondary',
      connectionKey: 'workspace-b', connectionId: 'connection-b',
      running: true, loaded: true, threadCount: 1, threads: [], pinned: false
    }] })
    sendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/resume') return { thread: { id: 'chat-b', contextUsage: USAGE }, initialTurnsPage: { data: [], nextCursor: 'older' } }
      if (method === 'thread/read') return { thread: { id: 'chat-b', readState: { revision: 'r1', firstUnread: { turnId: 'turn-0' } } } }
      return {}
    })

    const shown = await useSideChatStore.getState().showFollowed('parent', {
      threadId: 'chat-b', projectId: 'project-b', projectName: 'b', workspacePath: 'X:/b',
      title: 'Fix the build', status: 'running', createdAt: '2026-12-06T00:00:00Z'
    })

    expect(shown).toBe(true)
    const resume = sendConnectionRequest.mock.calls.find(([, method]) => method === 'thread/resume')
    expect(resume?.[0]).toBe('workspace-b')
    const key = [...useSideChatStore.getState().chats.keys()][0]
    expect(resume?.[4]).toMatchObject({ attachmentOwner: `warm:followed:${key}`, connectionId: 'connection-b' })
    expect(sendRequest).not.toHaveBeenCalledWith('thread/turns/list', expect.anything())
    expect(useDetailPanelStore.getState().getThreadState('parent').tabs[0]).toMatchObject({ kind: 'sideChat', label: 'Fix the build' })
    expect(sideChatsOf(useSideChatStore.getState().chats, 'parent')).toEqual([])

    notify?.({ method: 'turn/started', params: { turn: { id: 'turn-x', threadId: 'chat-b', status: 'running' } }, foreground: false, connectionKey: 'workspace-x' } as never)
    notify?.({ method: 'turn/started', params: { turn: { id: 'turn-1', threadId: 'chat-b', status: 'running' } }, foreground: false, connectionKey: 'workspace-b' } as never)
    useConnectionStore.setState({ status: 'disconnected' })

    expect(chat(key).turns.map((turn) => turn.id)).toEqual(['turn-1'])
    expect(chat(key).status).toBe('ready')

    expect(chat(key).contextUsage?.tokens).toBe(40_000)
    const report = (method: string, params: Record<string, unknown>): void =>
      notify?.({ method, params: { threadId: 'chat-b', ...params }, foreground: false, connectionKey: 'workspace-b' } as never)
    const queued = { id: 'worker-queue', threadId: 'chat-b', status: 'queued', displayText: 'Verify the build' }
    report('thread/queue/updated', { queuedInputs: [queued] })
    notify?.({ method: 'thread/queue/updated', params: { threadId: 'chat-b', queuedInputs: [] }, foreground: false, connectionKey: 'workspace-x' } as never)
    expect(chat(key).queuedInputs).toEqual([queued])
    report('thread/status/changed', { runtime: { maintenanceKind: 'compacting' } })
    expect(chat(key).compacting).toBe(true)
    await useSideChatStore.getState().interrupt(key)
    expect(sendConnectionRequest).toHaveBeenCalledWith('workspace-b', 'thread/maintenance/interrupt', { threadId: 'chat-b' },
      undefined, expect.objectContaining({ connectionId: 'connection-b' }))
    report('thread/status/changed', { runtime: {} })
    expect(chat(key).compacting).toBe(false)
    report('item/usage/delta', { contextUsage: { ...USAGE, tokens: 90_000 } })
    expect(chat(key).contextUsage?.tokens).toBe(90_000)
    report('system/event', { kind: 'compacting', tokenCount: 95_000 })
    expect(chat(key).contextUsage?.tokens).toBe(90_000)
    report('system/event', { kind: 'compacted', tokenCount: 20_000, percentLeft: 0.9 })
    expect(chat(key).contextUsage).toMatchObject({ tokens: 20_000, percentLeft: 0.9, contextWindow: 200_000 })

    useSideChatStore.getState().markRead(key)
    await vi.waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/readState/update', {
      threadId: 'chat-b', expectedRevision: 'r1', operation: { type: 'read' }
    }))
  })

  it('rolls back a failed next-step reply and retries on the followed connection without sending draft comments', async () => {
    useWorkspaceProjectsStore.setState({ projects: [{
      kind: 'local', projectId: 'project-b', path: 'X:/b', name: 'b', state: 'secondary',
      connectionKey: 'workspace-b', connectionId: 'connection-b',
      running: true, loaded: true, threadCount: 1, threads: [], pinned: false
    }] })
    sendRequest.mockImplementation(async (method: string) => method === 'thread/resume'
      ? { thread: { id: 'chat-b' }, currentState: {}, initialTurnsPage: { data: [
          { id: 'previous', threadId: 'chat-b', status: 'completed', items: [] }
        ] } }
      : {})
    const store = useSideChatStore.getState()
    await store.showFollowed('parent', {
      threadId: 'chat-b', projectId: 'project-b', projectName: 'b', workspacePath: 'X:/b',
      title: 'Fix the build', status: 'completed', createdAt: '2026-12-06T00:00:00Z'
    })
    const key = [...useSideChatStore.getState().chats.keys()][0]!
    const comment = { id: 'comment', kind: 'fileAnnotation' as const, path: 'X:/b/hero.png', target: 'Point 10%, 10%', targetKind: 'point' as const, location: { x: 10, y: 10 }, comment: 'Crop this' }
    useComposerContextStore.getState().addContext(key, comment)
    const answer = { text: 'Run the build', turnTrigger: 'nextStep' } as const
    sendRequest.mockRejectedValueOnce(new Error('Send failed'))
    await expect(store.send(key, answer)).rejects.toThrow('Send failed')
    expect(chat(key).turns.map((turn) => turn.id)).toEqual(['previous'])

    await store.send(key, answer)
    expect(sendConnectionRequest).toHaveBeenLastCalledWith('workspace-b', 'turn/start', expect.objectContaining({
      threadId: 'chat-b', turnTrigger: 'nextStep', input: [{ type: 'text', text: answer.text }]
    }), undefined, expect.objectContaining({ connectionId: 'connection-b', attachmentOwner: `warm:followed:${key}` }))
    expect(useComposerContextStore.getState().getContexts(key)).toEqual([comment])
  })

  it('keeps a followed chat attached until its last watcher leaves and its draft holds no comments', async () => {
    useWorkspaceProjectsStore.setState({ projects: [{
      kind: 'local', projectId: 'project-b', path: 'X:/b', name: 'b', state: 'secondary',
      connectionKey: 'workspace-b', connectionId: 'connection-b',
      running: true, loaded: true, threadCount: 1, threads: [], pinned: false
    }] })
    sendRequest.mockImplementation(async (method: string) => method === 'thread/resume'
      ? { thread: { id: 'chat-b' }, initialTurnsPage: { data: [] } }
      : {})
    const linked = { threadId: 'chat-b', projectId: 'project-b', workspacePath: 'X:/b', title: 'Fix the build', createdAt: '2026-12-06T00:00:00Z' }
    const store = useSideChatStore.getState()
    expect(await Promise.all([store.watchFollowed('parent', linked), store.watchFollowed('parent', linked)])).toEqual([true, true])

    store.unwatchFollowed('chat-b')
    expect(useSideChatStore.getState().chats.size).toBe(1)

    const [key] = useSideChatStore.getState().chats.keys()
    const comment = { id: 'comment', kind: 'fileAnnotation' as const, path: 'X:/b/hero.png', target: 'Point 10%, 10%', targetKind: 'point' as const, location: { x: 10, y: 10 }, comment: 'Crop this' }
    useComposerContextStore.getState().addContext(key!, comment)
    store.unwatchFollowed('chat-b')
    expect(useComposerContextStore.getState().getContexts(key!)).toEqual([comment])

    useComposerContextStore.getState().removeContext(key!, comment.id)
    await store.watchFollowed('parent', linked)
    store.unwatchFollowed('chat-b')
    expect(useSideChatStore.getState().chats.size).toBe(0)
  })

  it('does not show a followed chat whose project has no live connection', async () => {
    const shown = await useSideChatStore.getState().showFollowed('parent', {
      threadId: 'chat-c', projectId: 'project-c', projectName: 'c', workspacePath: 'X:/c',
      title: 'Cold', status: 'completed', createdAt: '2026-12-06T00:00:00Z'
    })

    expect(shown).toBe(false)
    expect(useSideChatStore.getState().chats.size).toBe(0)
  })

  it('closes the tab and reports the error when the fork fails', async () => {
    sendRequest.mockImplementation(async () => { throw new Error('boom') })

    await expect(useSideChatStore.getState().open('parent', { label: () => 'Side chat' })).rejects.toThrow('boom')

    expect(useDetailPanelStore.getState().getThreadState('parent').tabs).toEqual([])
    expect(useSideChatStore.getState().chats.size).toBe(0)
  })
})

describe('side slash command', () => {
  it('reads the question after /side or /btw and ignores other text', () => {
    expect(parseSideSlashCommand('/side')).toEqual({ question: '' })
    expect(parseSideSlashCommand('/side  why is this slow? ')).toEqual({ question: 'why is this slow?' })
    expect(parseSideSlashCommand('/BTW what changed')).toEqual({ question: 'what changed' })
    for (const text of ['/sidebar', 'side', 'ask /side later']) {
      expect(parseSideSlashCommand(text)).toBeNull()
    }
  })

  it('removes the command but keeps the rest of the message', () => {
    expect(withoutSideCommand([
      { type: 'text', value: '/side explain ' },
      { type: 'file', relativePath: 'src/retry.ts' }
    ])).toEqual([
      { type: 'text', value: 'explain ' },
      { type: 'file', relativePath: 'src/retry.ts' }
    ])
  })
})
