import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useThreadRestoration } from '../hooks/useThreadRestoration'
import { useConnectionStore } from '../stores/connectionStore'
import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { prepareThreadState, releaseThreadState } from '../stores/threadState'
import { finishThreadRestoration, stageThreadNotification, useThreadRestorationStore } from '../stores/threadRestoration'
import type { ThreadResumeResult } from '../stores/applyThreadRestoration'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { REMOTE_READ_AHEAD_SETTLE_MS } from '../stores/remoteThreadReadAhead'
import { applyThreadNotification } from '../stores/threadNotifications'
import { applyThreadServerRequest } from '../stores/threadServerRequests'
import { getThreadConnection } from '../stores/threadConnectionStore'
import { noteAutoCompactDefaultChanged } from '../utils/threadContextUsage'

vi.mock('../utils/startPendingWelcomeTurn', () => ({ startPendingWelcomeTurn: vi.fn() }))

const props = { workspaceKey: 'workspace', protocolWorkspacePath: 'workspace', locale: 'en' as const }
const requests: Array<{
  threadId: string
  apply(result: ThreadResumeResult): void
  resolve(result: ThreadResumeResult): void
  reject(error: unknown): void
}> = []
const sendRequest = vi.fn()
let preview: Promise<unknown>

function thread(id: string): Thread {
  return {
    id, userId: 'local', workspacePath: 'workspace', metadata: {}, displayName: id,
    originChannel: 'dotcraft-desktop', status: 'active', configuration: { mode: 'agent' },
    createdAt: '2026-11-07T00:00:00Z', lastActiveAt: '2026-11-07T00:00:00Z', turns: [],
    runtime: { running: false, waitingOnApproval: false, waitingOnInput: false, waitingOnPlanConfirmation: false }
  }
}

function snapshot(id: string, text = '', waiting = false): ThreadResumeResult {
  return {
    thread: { ...thread(id), runtime: { ...thread(id).runtime, running: Boolean(text), waitingOnInput: waiting } },
    instructionSources: [],
    currentState: {
      turnId: text ? 'turn-current' : undefined, turnStatus: text ? 'running' : undefined,
      itemCount: text ? 1 : 0, pendingRequests: []
    },
    initialTurnsPage: {
      data: text ? [{
        id: 'turn-current', threadId: id, status: 'running', startedAt: '2026-11-07T00:00:00Z',
        itemsView: 'summary', itemCount: 1,
        items: [{ id: 'message', type: 'agentMessage', status: 'streaming', payload: { text }, createdAt: '2026-11-07T00:00:00Z' }]
      }] : [], nextCursor: 'older'
    }
  } as unknown as ThreadResumeResult
}

function respond(id: string, result = snapshot(id)): void {
  const request = requests.find(request => request.threadId === id)
  if (!request) throw new Error('Missing restore')
  requests.splice(requests.indexOf(request), 1)
  request.apply(result)
  request.resolve(result)
}

beforeEach(() => {
  finishThreadRestoration()
  requests.length = 0
  for (let i = 0; i < 13; i++) releaseThreadState('thread-' + i)
  useThreadStore.getState().reset()
  useConversationStore.getState().reset()
  useConnectionStore.getState().reset()
  useUIStore.setState({ pendingWelcomeTurn: null, planApprovalDismissed: {} })
  preview = Promise.resolve({ data: [], nextCursor: null })
  sendRequest.mockReset().mockImplementation((method, params, _timeout, options) => {
    if (method === 'thread/resume') {
      return new Promise((resolve, reject) => requests.push({
        threadId: params.threadId, apply: options.onResponse, resolve, reject
      }))
    }
    if (method === 'thread/read') return Promise.resolve({ thread: thread(params.threadId) })
    if (method === 'thread/turns/list') return preview
    return Promise.resolve({})
  })
  installDesktopApiMock({ appServer: { sendRequest,
    sendConnectionRequest: (_key, method, params, timeout, options) => sendRequest(method, params, timeout, options) } })
  useWorkspaceProjectsStore.getState().reset()
  useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'workspace', connectionId: 'connection-1' })
  useThreadStore.getState().setThreadList(
    Array.from({ length: 13 }, (_, i) => ({ ...thread('thread-' + i), runtime: undefined })),
    'workspace'
  )
})

afterEach(() => finishThreadRestoration())

async function select(id: string): Promise<void> {
  await act(async () => useThreadStore.getState().setActiveThreadId(id))
}

describe('thread restoration', () => {
  it('uses only the resume page, replaces covered deltas and continues from the response text', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    expect(requests).toHaveLength(1)
    expect(sendRequest).toHaveBeenCalledWith('thread/resume', {
      threadId: 'thread-0',
      initialTurnsPage: expect.objectContaining({
        limit: 5, itemsView: 'summary',
        summaryTools: expect.arrayContaining([{ name: 'TodoWrite' }])
      })
    }, undefined, expect.anything())
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read' || method === 'thread/turns/list')).toBe(false)
    expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
    const covered = vi.fn()
    expect(stageThreadNotification('thread-0', covered)).toBe(true)
    await act(async () => {
      respond('thread-0', snapshot('thread-0', 'authoritative'))
      expect(stageThreadNotification('thread-0', () => {})).toBe(false)
      useConversationStore.getState().onAgentMessageDelta(' suffix')
    })
    await waitFor(() => expect(useConversationStore.getState().streamingMessage).toBe('authoritative suffix'))
    expect(covered).not.toHaveBeenCalled()
    expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['turn-current'])
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read' || method === 'thread/turns/list')).toBe(false)
  })

  it('does not overwrite content acquired while a read-only preview was pending', async () => {
    let show!: (value: unknown) => void
    preview = new Promise(resolve => { show = resolve })
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await act(async () => requests.shift()!.reject(new Error('Resume failed')))
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/turns/list')).toBe(true)
    const conversation = getThreadConversation('thread-0')!
    act(() => conversation.getState().setTurns([{
      id: 'new-turn', threadId: 'thread-0', status: 'running', startedAt: thread('thread-0').createdAt,
      items: [{ id: 'new-message', type: 'agentMessage', status: 'streaming', text: 'Live content', createdAt: thread('thread-0').createdAt }]
    }]))
    await act(async () => show({
      data: [{ id: 'old-turn', threadId: 'thread-0', status: 'completed', items: [] }]
    }))
    expect(conversation.getState().turns.map(turn => turn.id)).toEqual(['new-turn'])
    expect(conversation.getState().turns[0].items[0].text).toBe('Live content')
    expect(useThreadStore.getState().activeThreadLoadError?.threadId).toBe('thread-0')
  })

  it('retains matching logical input requests that arrived before the baseline and drops resolved ones', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    const input = {
      threadId: 'thread-0', turnId: 'turn-current', requestId: 'input-current', isBlocking: true,
      questions: [{ id: 'q', header: 'Choice', question: 'Continue?', options: [] }]
    }
    act(() => {
      useThreadStore.getState().parkUserInput('thread-0', { bridgeId: 'bridge-original', turnId: 'turn-current', rawParams: input })
      useThreadStore.getState().parkApproval('thread-0', {
        bridgeId: 'resolved', turnId: 'turn-current', rawParams: { requestId: 'already-resolved' }
      })
    })
    const result = snapshot('thread-0', 'waiting', true)
    result.currentState.pendingRequests = [{
      method: 'item/tool/requestUserInput', requestId: 'input-current', turnId: 'turn-current', itemId: 'question', isBlocking: true
    }]
    await act(async () => respond('thread-0', result))
    expect(useConversationStore.getState().pendingUserInput).toMatchObject({
      bridgeId: 'bridge-original', requestId: 'input-current', turnId: 'turn-current', isBlocking: true
    })
    expect(useConversationStore.getState().pendingApproval).toBeNull()
    expect(useConversationStore.getState().turnStatus).toBe('waitingInput')
  })

  it('reuses an attached warm view, including its live output, without another restore', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await act(async () => respond('thread-0', snapshot('thread-0', 'warm')))
    await select('thread-1')
    await act(async () => respond('thread-1'))
    act(() => getThreadConversation('thread-0')!.setState({ streamingMessage: 'warm updated' }))
    sendRequest.mockClear()
    await select('thread-0')
    expect(useConversationStore.getState().streamingMessage).toBe('warm updated')
    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/read' || method === 'thread/resume')).toEqual([])
  })

  it('retains confirmed settings when returning to a warm conversation without reloading it', async () => {
    const hook = renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await act(async () => respond('thread-0'))
    await select('thread-1')
    await act(async () => respond('thread-1'))
    const context = { locale: 'en' as const, foreground: true, ...hook.result.current,
      reloadThreadList: async () => {} }
    act(() => {
      applyThreadNotification({ method: 'thread/settings/updated',
        connectionKey: 'workspace', connectionId: 'connection-1',
        params: { threadId: 'thread-0', mode: 'plan' }
      }, context)
    })
    sendRequest.mockClear()

    await select('thread-0')

    expect(useConversationStore.getState().threadMode).toBe('plan')
    expect(useThreadStore.getState().activeThread?.configuration?.mode).toBe('plan')
    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/read' || method === 'thread/resume')).toEqual([])
  })

  it('keeps tools and interactive requests live across workspaces without reloading the warm transcript', async () => {
    const hook = renderHook(value => useThreadRestoration(value), { initialProps: props })
    await select('thread-0')
    await act(async () => respond('thread-0', snapshot('thread-0', 'A')))
    const original = getThreadConversation('thread-0')!
    act(() => {
      original.getState().onItemStarted({ threadId: 'thread-0', turnId: 'turn-current',
        item: { id: 'tool', type: 'toolCall', createdAt: '2026-11-07T00:00:01Z',
          payload: { toolName: 'Exec', callId: 'call', arguments: '{}' } } })
      useWorkspaceProjectsStore.getState().setPayload({
        foregroundWorkspacePath: 'other', foregroundProjectId: 'other', secondaryLimit: 8,
        projects: [
          { path: 'workspace', name: 'A', state: 'secondary', loaded: true, running: true,
            threadCount: 1, threads: [], pinned: false, connectionKey: 'workspace', connectionId: 'connection-1' },
          { path: 'other', name: 'B', state: 'foreground', loaded: true, running: true,
            threadCount: 1, threads: [], pinned: false, connectionKey: 'other', connectionId: 'other-1' }
        ]
      })
      useThreadStore.getState().resetForeground()
      useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'other', connectionId: 'other-1' })
      useThreadStore.getState().setThreadList([thread('thread-1')], 'other')
      hook.rerender({ ...props, workspaceKey: 'other', protocolWorkspacePath: 'other' })
      useThreadStore.getState().setActiveThreadId('thread-1')
    })
    await act(async () => respond('thread-1', snapshot('thread-1', 'B')))
    const context = { locale: 'en' as const, foreground: true, ...hook.result.current,
      reloadThreadList: async () => {} }
    act(() => {
      applyThreadNotification({ method: 'item/completed', connectionKey: 'workspace', connectionId: 'connection-1',
        foreground: false, params: { threadId: 'thread-0', turnId: 'turn-current', item: {
          id: 'result', type: 'toolResult', status: 'completed', createdAt: '2026-11-07T00:00:02Z',
          payload: { callId: 'call', result: 'Finished in A', success: true }
        } } }, context)
      applyThreadNotification({ method: 'item/agentMessage/delta', connectionKey: 'workspace', connectionId: 'connection-1',
        foreground: false, params: { threadId: 'thread-0', delta: ' updated' } }, context)
      applyThreadServerRequest({ method: 'item/approval/request', bridgeId: 'A-bridge',
        connectionKey: 'workspace', connectionId: 'connection-1', params: {
          threadId: 'thread-0', turnId: 'turn-current', itemId: 'approval', requestId: 'A-request',
          approvalType: 'command', operation: 'exec', target: 'test'
        } })
    })
    await waitFor(() => expect(original.getState().streamingMessage).toBe('A updated'))
    expect(original.getState().turns.flatMap(turn => turn.items).find(item => item.toolCallId === 'call')?.result).toBe('Finished in A')
    expect(useConversationStore.getState().streamingMessage).toBe('B')
    expect(useConversationStore.getState().pendingApproval).toBeNull()
    expect(useThreadStore.getState().parkedApprovals.get('thread-0')?.[0].bridgeId).toBe('A-bridge')
    sendRequest.mockClear()
    act(() => {
      useThreadStore.getState().resetForeground()
      useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'workspace', connectionId: 'connection-1' })
      useThreadStore.getState().setThreadList([thread('thread-0')], 'workspace')
      hook.rerender(props)
      useThreadStore.getState().setActiveThreadId('thread-0')
    })
    expect(getThreadConversation('thread-0')).toBe(original)
    expect(useConversationStore.getState().streamingMessage).toBe('A updated')
    expect(useConversationStore.getState().pendingApproval?.bridgeId).toBe('A-bridge')
    expect(getThreadConnection('thread-0')?.connectionId).toBe('connection-1')
    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/read' || method === 'thread/resume')).toEqual([])
  })

  it('retains a restored plan choice across selection and a warm return without another request', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    const result = snapshot('thread-0')
    result.thread.configuration = { mode: 'plan' }
    result.thread.runtime = {
      running: false, waitingOnApproval: false, waitingOnInput: false, waitingOnPlanConfirmation: true
    }
    result.thread.plan = { title: 'Plan', overview: '', content: 'Do it', todos: [] }
    result.currentState = {
      turnId: 'plan-turn', turnStatus: 'completed', planTurnId: 'plan-turn', itemCount: 0, pendingRequests: []
    }
    result.initialTurnsPage = {
      data: [{
        id: 'plan-turn', threadId: 'thread-0', status: 'completed', startedAt: '2026-11-07T00:00:00Z',
        itemsView: 'summary', itemCount: 0, items: []
      }], nextCursor: null
    }
    await act(async () => respond('thread-0', result))
    expect(useThreadStore.getState().pendingPlanConfirmationThreadIds.has('thread-0')).toBe(true)
    expect(useConversationStore.getState().restoredPlanTurnId).toBe('plan-turn')

    await select('thread-1')
    await act(async () => respond('thread-1'))
    sendRequest.mockClear()
    await select('thread-0')
    expect(useConversationStore.getState().restoredPlanTurnId).toBe('plan-turn')
    expect(useThreadStore.getState().pendingPlanConfirmationThreadIds.has('thread-0')).toBe(true)
    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/read' || method === 'thread/resume')).toEqual([])
  })

  it('keeps a newer selection authoritative when an earlier restore finishes late', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await select('thread-1')
    await act(async () => respond('thread-1'))
    await act(async () => respond('thread-0', snapshot('thread-0', 'late')))
    expect(useThreadStore.getState().activeThread?.id).toBe('thread-1')
    expect(useConversationStore.getState().turns).toHaveLength(0)
    expect(sendRequest).toHaveBeenCalledWith('thread/unsubscribe', { threadId: 'thread-0' }, undefined,
      { connectionId: 'connection-1', attachmentOwner: 'warm' })
  })

  it('does not let an older same-thread request release a newer selected lifetime', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await select('thread-1')
    await act(async () => respond('thread-1'))
    await select('thread-0')
    await act(async () => respond('thread-0', snapshot('thread-0', 'old')))
    expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
    await act(async () => respond('thread-0', snapshot('thread-0', 'current')))
    expect(useConversationStore.getState().streamingMessage).toBe('current')
    expect(getThreadConversation('thread-0')).toBeDefined()
  })

  it('releases an archived selection instead of retaining it as warm', async () => {
    const hook = renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await act(async () => respond('thread-0'))
    await act(async () => {
      applyThreadNotification({ method: 'thread/archived',
        connectionKey: 'workspace', connectionId: 'connection-1', params: { threadId: 'thread-0' }
      }, { locale: 'en', foreground: true, ...hook.result.current, reloadThreadList: async () => {} })
    })
    expect(useThreadStore.getState().activeThreadId).toBeNull()
    expect(getThreadConversation('thread-0')).toBeUndefined()
    expect(getThreadConnection('thread-0')).toBeUndefined()
  })

  it('releases the oldest attachment when an eleventh warm view is left', async () => {
    renderHook(() => useThreadRestoration(props))
    for (let i = 0; i < 12; i++) {
      await select('thread-' + i)
      await act(async () => respond('thread-' + i))
    }
    expect(sendRequest).toHaveBeenCalledWith('thread/unsubscribe', { threadId: 'thread-0' }, undefined,
      { connectionId: 'connection-1', attachmentOwner: 'warm' })
    expect(getThreadConversation('thread-0')).toBeUndefined()
    expect(getThreadConversation('thread-1')).toBeDefined()
  })

  it('refreshes a warm Auto thread context usage after the default auto-compact window changes', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await act(async () => respond('thread-0'))
    await select('thread-1')
    await act(async () => respond('thread-1'))

    const updatedUsage = {
      tokens: 40_000, contextWindow: 400_000, autoContextWindow: 400_000,
      autoCompactThreshold: 387_000, warningThreshold: 367_000, errorThreshold: 377_000, percentLeft: 0.9
    }
    sendRequest.mockClear()
    sendRequest.mockImplementation((method, params, _timeout, options) => {
      if (method === 'thread/read') return Promise.resolve({ thread: { ...thread(params.threadId), contextUsage: updatedUsage } })
      if (method === 'thread/resume') {
        return new Promise((resolve, reject) => requests.push({
          threadId: params.threadId, apply: options.onResponse, resolve, reject
        }))
      }
      return Promise.resolve({})
    })

    noteAutoCompactDefaultChanged()
    await select('thread-0')

    await waitFor(() => expect(useConversationStore.getState().contextUsage?.autoContextWindow).toBe(400_000))
    expect(sendRequest).toHaveBeenCalledWith('thread/read', { threadId: 'thread-0' }, undefined, { connectionId: 'connection-1' })
  })

  it('discards stale connection results even when their thread id matches', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    act(() => useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'workspace', connectionId: 'connection-2' }))
    await waitFor(() => expect(requests).toHaveLength(2))
    await act(async () => respond('thread-0', snapshot('thread-0', 'old connection')))
    expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
    await act(async () => respond('thread-0', snapshot('thread-0', 'new connection')))
    expect(useConversationStore.getState().streamingMessage).toBe('new connection')
  })

  it('discovers an archived thread on resume failure and keeps its read-only history', async () => {
    const archived = { ...thread('thread-0'), status: 'archived' as const }
    preview = Promise.resolve({ data: [{ id: 'saved', threadId: archived.id, status: 'completed', items: [] }] })
    renderHook(() => useThreadRestoration(props))
    await select(archived.id)
    sendRequest.mockImplementation(method => method === 'thread/read' ? Promise.resolve({ thread: archived }) : preview)
    await act(async () => requests.shift()!.reject(new Error('Thread not active')))
    expect(useThreadStore.getState().activeThread?.status).toBe('archived')
    expect(useThreadStore.getState().activeThreadLoadError).toBeNull()
    expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['saved'])
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
  })

  it('releases a read-only archived view immediately when navigating away without unsubscribing', async () => {
    const archived = { ...thread('thread-0'), status: 'archived' as const }
    useThreadStore.getState().setThreadList([archived, thread('thread-1')], 'workspace')
    sendRequest.mockImplementation((method, params, _timeout, options) => {
      if (method === 'thread/resume') {
        return new Promise((resolve, reject) => requests.push({
          threadId: params.threadId, apply: options.onResponse, resolve, reject
        }))
      }
      if (method === 'thread/read') {
        return Promise.resolve({ thread: params.threadId === 'thread-0' ? archived : thread(params.threadId) })
      }
      if (method === 'thread/turns/list') return preview
      return Promise.resolve({})
    })
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    await waitFor(() => expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull())
    expect(getThreadConversation('thread-0')).toBeDefined()

    sendRequest.mockClear()
    await select('thread-1')
    expect(getThreadConversation('thread-0')).toBeUndefined()
    expect(getThreadConnection('thread-0')).toBeUndefined()
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/unsubscribe')).toBe(false)
  })

  it('skips read-only preview when cached turns are already present', async () => {
    prepareThreadState('thread-0')
    getThreadConversation('thread-0')!.getState().setTurns([{
      id: 'cached-turn', threadId: 'thread-0', status: 'completed', startedAt: thread('thread-0').createdAt,
      items: [{ id: 'cached-msg', type: 'agentMessage', status: 'completed', text: 'Cached', createdAt: thread('thread-0').createdAt }]
    }])
    renderHook(() => useThreadRestoration(props))
    sendRequest.mockClear()
    await select('thread-0')
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(useConversationStore.getState().turns[0].id).toBe('cached-turn')
    await act(async () => requests.shift()!.reject(new Error('Resume failed')))
    expect(useConversationStore.getState().turns[0].id).toBe('cached-turn')
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/turns/list')).toBe(false)
  })

  it('skips read-only preview when the thread summary already carries live runtime state', async () => {
    useThreadStore.getState().setThreadList([thread('thread-0')], 'workspace')
    renderHook(() => useThreadRestoration(props))
    sendRequest.mockClear()
    await select('thread-0')
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read' || method === 'thread/turns/list')).toBe(false)
  })

  it('loads a read-only preview only after resume fails and preserves the failure', async () => {
    preview = Promise.resolve({ data: [{ id: 'saved', threadId: 'thread-0', status: 'completed', items: [] }] })
    renderHook(() => useThreadRestoration(props))
    await select('thread-0')
    const reads = () => sendRequest.mock.calls.filter(([method]) => method === 'thread/read' || method === 'thread/turns/list')
    expect(reads()).toHaveLength(0)
    await act(async () => requests.shift()!.reject(new Error('Resume failed')))
    expect(reads()).toHaveLength(2)
    expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['saved'])
    expect(useThreadStore.getState().activeThreadLoadError?.threadId).toBe('thread-0')
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
  })

  it('observes and resumes a selected thread that is outside the currently loaded thread list page', async () => {
    renderHook(() => useThreadRestoration(props))
    await select('thread-unlisted-page-2')
    expect(requests.map(request => request.threadId)).toEqual(['thread-unlisted-page-2'])
    await act(async () => respond('thread-unlisted-page-2', snapshot('thread-unlisted-page-2', 'page-2-text')))
    expect(useConversationStore.getState().streamingMessage).toBe('page-2-text')
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
    releaseThreadState('thread-unlisted-page-2')
  })

  it('defers sub-agent child discovery until after thread/resume completes', async () => {
    const ensureChildren = vi.spyOn(useSubAgentStore.getState(), 'ensureChildren').mockResolvedValue(undefined)
    try {
      renderHook(() => useThreadRestoration(props))
      await select('thread-0')
      expect(requests).toHaveLength(1)
      expect(ensureChildren).not.toHaveBeenCalled()

      await act(async () => respond('thread-0', snapshot('thread-0', 'ready')))
      expect(ensureChildren).toHaveBeenCalledWith('thread-0')
    } finally {
      ensureChildren.mockRestore()
    }
  })

  it('retries remote thread/resume timeouts with backoff and shows read-only preview while retrying', async () => {
    vi.useFakeTimers()
    try {
      const remoteKey = 'remote:device-1:proj-1'
      useConnectionStore.getState().setStatus({
        status: 'connected', connectionKey: remoteKey, connectionId: 'remote-conn-1'
      })
      useThreadStore.getState().setThreadList([thread('thread-0')], remoteKey)
      preview = Promise.resolve({
        data: [{ id: 'preview-turn', threadId: 'thread-0', status: 'completed', items: [] }],
        nextCursor: 'older-preview'
      })
      renderHook(() => useThreadRestoration({
        workspaceKey: remoteKey, protocolWorkspacePath: '/remote/ws', locale: 'en'
      }))

      await select('thread-0')
      expect(requests).toHaveLength(1)

      const timeoutError = Object.assign(new Error("Request 'thread/resume' timed out."), { name: 'TimeoutError' })
      await act(async () => {
        requests.shift()!.reject(timeoutError)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
      expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['preview-turn'])

      await act(async () => {
        await vi.advanceTimersByTimeAsync(750)
      })
      expect(requests).toHaveLength(1)
      await act(async () => respond('thread-0', snapshot('thread-0', 'recovered')))
      expect(requests).toHaveLength(1)
      await act(async () => respond('thread-0', snapshot('thread-0', 'recovered')))
      expect(useConversationStore.getState().streamingMessage).toBe('recovered')
      expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('applies remote read-ahead summary turns immediately while thread/resume is still in flight', async () => {
    vi.useFakeTimers()
    try {
      const remoteKey = 'remote:device-1:proj-2'
      useConnectionStore.getState().setStatus({
        status: 'connected', connectionKey: remoteKey, connectionId: 'remote-conn-2'
      })
      useThreadStore.getState().setThreadList([thread('thread-0')], remoteKey)
      preview = Promise.resolve({
        data: [{ id: 'ahead-turn', threadId: 'thread-0', status: 'completed', items: [] }],
        nextCursor: 'older-ahead',
        itemsRevision: 'v1:10:500:1:9:ahead-turn:1:2'
      })
      renderHook(() => useThreadRestoration({
        workspaceKey: remoteKey, protocolWorkspacePath: '/remote/ws', locale: 'en'
      }))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
        await Promise.resolve()
        await Promise.resolve()
      })
      const listCallsBeforeSelect = sendRequest.mock.calls.filter(([method]) => method === 'thread/turns/list').length
      expect(listCallsBeforeSelect).toBe(1)

      await select('thread-0')
      expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
      expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['ahead-turn'])
      expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/turns/list')).toHaveLength(1)
      expect(sendRequest).toHaveBeenCalledWith('thread/resume', { threadId: 'thread-0', excludeTurns: true }, undefined, expect.anything())
      expect(requests).toHaveLength(1)

      await act(async () => respond('thread-0', {
        thread: thread('thread-0'),
        instructionSources: [],
        currentState: { itemCount: 2, pendingRequests: [] },
        itemsRevision: 'v1:10:500:1:9:ahead-turn:1:2'
      } as unknown as ThreadResumeResult))
      expect(requests).toHaveLength(0)
      expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
      expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['ahead-turn'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reuses concurrent remote preview when itemsRevision matches even if resume finishes first and replays post-resume events', async () => {
    const remoteKey = 'remote:device-1:proj-3'
    useConnectionStore.getState().setStatus({
      status: 'connected', connectionKey: remoteKey, connectionId: 'remote-conn-3'
    })
    useThreadStore.getState().setThreadList([thread('thread-0')], remoteKey)
    let resolvePreview!: (value: unknown) => void
    preview = new Promise(resolve => { resolvePreview = resolve })
    renderHook(() => useThreadRestoration({
      workspaceKey: remoteKey, protocolWorkspacePath: '/remote/ws', locale: 'en'
    }))

    await select('thread-0')
    expect(sendRequest).toHaveBeenCalledWith('thread/resume', { threadId: 'thread-0', excludeTurns: true }, undefined, expect.anything())
    const preResume = vi.fn()
    const postResume = vi.fn()
    expect(stageThreadNotification('thread-0', preResume)).toBe(true)

    await act(async () => respond('thread-0', {
      thread: thread('thread-0'),
      instructionSources: [],
      currentState: { itemCount: 1, pendingRequests: [] },
      itemsRevision: 'v1:5:200:1:4:turn-1:1:1'
    } as unknown as ThreadResumeResult))
    expect(preResume).not.toHaveBeenCalled()
    expect(useThreadRestorationStore.getState().restoringThreadId).toBe('thread-0')
    expect(stageThreadNotification('thread-0', postResume)).toBe(true)

    await act(async () => {
      resolvePreview({
        data: [{ id: 'turn-1', threadId: 'thread-0', status: 'completed', items: [] }],
        nextCursor: 'older-1',
        itemsRevision: 'v1:5:200:1:4:turn-1:1:1'
      })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(requests).toHaveLength(0)
    expect(preResume).not.toHaveBeenCalled()
    expect(postResume).toHaveBeenCalledTimes(1)
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
    expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['turn-1'])
  })

  it('falls back to warm full thread/resume when remote preview itemsRevision differs', async () => {
    const remoteKey = 'remote:device-1:proj-4'
    useConnectionStore.getState().setStatus({
      status: 'connected', connectionKey: remoteKey, connectionId: 'remote-conn-4'
    })
    useThreadStore.getState().setThreadList([thread('thread-0')], remoteKey)
    preview = Promise.resolve({
      data: [{ id: 'stale-turn', threadId: 'thread-0', status: 'completed', items: [] }],
      nextCursor: null,
      itemsRevision: 'v1:old'
    })
    renderHook(() => useThreadRestoration({
      workspaceKey: remoteKey, protocolWorkspacePath: '/remote/ws', locale: 'en'
    }))

    await select('thread-0')
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(useConversationStore.getState().turns.map(turn => turn.id)).toEqual(['stale-turn'])

    await act(async () => respond('thread-0', {
      thread: thread('thread-0'),
      instructionSources: [],
      currentState: { itemCount: 1, pendingRequests: [] },
      itemsRevision: 'v1:newer'
    } as unknown as ThreadResumeResult))
    expect(requests).toHaveLength(1)
    expect(sendRequest).toHaveBeenLastCalledWith('thread/resume', expect.objectContaining({
      threadId: 'thread-0',
      initialTurnsPage: expect.objectContaining({ limit: 5, itemsView: 'summary' })
    }), undefined, expect.anything())

    await act(async () => respond('thread-0', snapshot('thread-0', 'fresh')))
    expect(useThreadRestorationStore.getState().restoringThreadId).toBeNull()
    expect(useConversationStore.getState().streamingMessage).toBe('fresh')
  })

  it('skips concurrent remote preview when opening a new thread with a pending welcome submission', async () => {
    const remoteKey = 'remote:device-1:proj-welcome'
    useConnectionStore.getState().setStatus({
      status: 'connected', connectionKey: remoteKey, connectionId: 'remote-conn-welcome'
    })
    useThreadStore.getState().setThreadList([thread('thread-welcome')], remoteKey)
    useUIStore.getState().setPendingWelcomeTurn({
      threadId: 'thread-welcome',
      text: 'Hello remote',
      inputParts: [{ type: 'text', text: 'Hello remote' }]
    })
    preview = new Promise(() => {})
    renderHook(() => useThreadRestoration({
      workspaceKey: remoteKey, protocolWorkspacePath: '/remote/ws', locale: 'en'
    }))

    await select('thread-welcome')
    expect(sendRequest).not.toHaveBeenCalledWith('thread/turns/list', expect.anything(), undefined, expect.anything())
    expect(sendRequest).toHaveBeenCalledWith('thread/resume', expect.objectContaining({
      threadId: 'thread-welcome',
      initialTurnsPage: expect.objectContaining({ limit: 5, itemsView: 'summary' })
    }), undefined, expect.anything())
    expect(sendRequest).not.toHaveBeenCalledWith('thread/resume', expect.objectContaining({ excludeTurns: true }), undefined, expect.anything())
  })
})
