import './setupPluginRuntime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import { installDesktopApiMock } from './desktopApiMock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConversationPanel } from '../components/layout/ConversationPanel'
import { useConnectionStore } from '../stores/connectionStore'
import { useThreadRestoration } from '../hooks/useThreadRestoration'
import { loadThreadHistoryGap, useThreadHistoryStore } from '../stores/threadHistoryStore'
import { releaseThreadState } from '../stores/threadState'
import { makeRestoreResult } from './threadRestorationFixtures'
import { coreToolFields } from './testToolPresentation'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import type { Thread } from '../types/thread'

function makeThread(id: string): Thread {
  return {
    id,
    displayName: `Thread ${id}`,
    status: 'active',
    originChannel: 'dotcraft-desktop',
    createdAt: '2024-01-01T00:00:00Z',
    lastActiveAt: '2024-01-01T12:00:00Z',
    workspacePath: 'X:\\fixtures\\workspace',
    userId: 'local',
    metadata: {},
    turns: []
  }
}

describe('ConversationPanel load error', () => {
  const sendConnectionRequest = vi.fn()

  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: vi.fn().mockResolvedValue({ locale: 'en' }) },
      appServer: { sendConnectionRequest, sendRequest: vi.fn().mockResolvedValue({}) },
      voice: undefined,
      file: { readFile: vi.fn().mockResolvedValue('{}') },
      shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
      workspace: { saveImageToTemp: vi.fn() }
    })
    useConversationStore.getState().reset()
    useConnectionStore.getState().reset()
    useThreadStore.getState().reset()
    useUIStore.setState({ activeMainView: 'conversation', planApprovalDismissed: {} })
  })

  it('shows the selected thread failure while the previous thread object is still retained', () => {
    const threads = useThreadStore.getState()
    threads.setActiveThreadId('thread-a')
    threads.setActiveThread(makeThread('thread-a'))
    threads.setActiveThreadId('thread-b')
    threads.setActiveThreadLoadError('thread-b', 'Thread history is unavailable.')
    expect(useThreadStore.getState().activeThread?.id).toBe('thread-a')

    render(<LocaleProvider><ConversationPanel workspacePath="X:\\fixtures\\workspace" /></LocaleProvider>)

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('log')).toBeNull()
  })

  it('keeps failed-resume history pageable but not actionable until a successful resume', async () => {
    const thread = makeThread('preview')
    const turn = (id: string) => ({
      id, threadId: thread.id, status: 'completed', createdAt: thread.createdAt, startedAt: thread.createdAt,
      items: [
        { id: id + '-user', type: 'userMessage', payload: { text: id } },
        { id: id + '-edit', type: 'toolCall', payload: {
          callId: id, toolName: 'EditFile', ...coreToolFields('EditFile'), arguments: {}
        } },
        { id: id + '-result', type: 'toolResult', payload: {
          callId: id, success: true, structuredContent: {
            kind: 'fileChange', diffDeferred: true,
            changes: [{ path: 'note.txt', kind: 'update', additions: 1, deletions: 1 }]
          }
        } },
        { id: id + '-answer', type: 'agentMessage', payload: { phase: 'final', text: 'Done' } }
      ].map(item => ({ ...item, status: 'completed', createdAt: thread.createdAt }))
    })
    sendConnectionRequest.mockImplementation(async (_key, method, params, _timeout, options) => {
      if (method === 'thread/resume') {
        if (options.connectionId === 'first') throw new Error('Runtime unavailable')
        const response = makeRestoreResult({ ...thread, turns: [turn('restored')] })
        options.onResponse(response)
        return response
      }
      if (method === 'thread/read') return { thread }
      if (method === 'thread/turns/list') return params.cursor === 'previous'
        ? { data: [turn('earlier')] } : { data: [turn('recent')], nextCursor: 'previous' }
      return {}
    })
    const connect = (connectionId: string) => useConnectionStore.getState().setStatus({
      status: 'connected', connectionKey: 'workspace', connectionId
    })
    connect('first')
    const threads = useThreadStore.getState()
    const direct = { current: { threadId: thread.id, workspaceKey: 'workspace', connectionKey: 'workspace', connectionId: 'first' } }
    const hook = renderHook(() => useThreadRestoration({
      workspaceKey: 'workspace', protocolWorkspacePath: thread.workspacePath, locale: 'en'
    }, undefined, direct))
    await act(async () => threads.setActiveThreadId(thread.id))
    const panel = render(<LocaleProvider><ConversationPanel workspacePath={thread.workspacePath} /></LocaleProvider>)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('log')).toHaveTextContent('recent')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit message' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()

    await act(async () => loadThreadHistoryGap(useThreadHistoryStore.getState().gaps[0].id, 'older'))
    expect(screen.getByRole('log')).toHaveTextContent('earlier')
    act(() => threads.setThreadList([thread], 'workspace'))
    act(() => threads.setActiveThreadId(thread.id))
    act(() => threads.setActiveThread({ ...thread, displayName: 'Renamed' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()

    await act(async () => connect('second'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('log')).toHaveTextContent('restored')
    expect(screen.getByRole('button', { name: 'Edit message' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    panel.unmount()
    hook.unmount()
    releaseThreadState(thread.id)
  })
})
