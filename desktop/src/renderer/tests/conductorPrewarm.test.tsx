import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { prewarmConductor, registerConductorPrewarmer } from '../components/conductor/conductorPrewarm'
import { ConversationPanel } from '../components/layout/ConversationPanel'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useDetailPanelLifecycle } from '../hooks/useDetailPanelLifecycle'
import { useForegroundThreadNavigation } from '../hooks/useForegroundThreadNavigation'
import { useConnectionStore } from '../stores/connectionStore'
import { activateThreadConversation, getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { enterSpace, startSpaceTracking, useSpaceStore } from '../stores/spaceStore'
import { releaseThreadConnection } from '../stores/threadConnectionStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/conversation/ThreadHeader', () => ({ ThreadHeader: () => null }))
vi.mock('../components/conversation/InputComposer', () => ({ InputComposer: () => null }))
vi.mock('../components/conversation/ConversationWelcome', () => ({ ConversationWelcome: () => <div data-testid="welcome" /> }))

const CONDUCTOR: OwnedThreadRecord = {
  pluginId: 'conductor',
  key: 'conductor',
  space: 'conductor',
  title: 'Conductor',
  threadId: 'thread-conductor',
  workspacePath: '/chats',
  fingerprint: ''
}

const PROJECT_PATH = '/project'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

function makeProject(
  path: string,
  state: WorkspaceProjectSummary['state'],
  connectionId: string
): WorkspaceProjectSummary {
  return {
    path,
    name: path === '/chats' ? 'Chats' : 'Project',
    kind: path === '/chats' ? 'chat' : 'local',
    state,
    running: true,
    loaded: true,
    connectionKey: path,
    connectionId,
    threadCount: 0,
    threads: [],
    pinned: false
  }
}

function makeThread(id: string, workspacePath: string): Thread {
  return {
    id,
    displayName: id === CONDUCTOR.threadId ? 'Conductor' : 'Regular chat',
    status: 'active',
    originChannel: 'dotcraft-desktop',
    createdAt: '2026-01-01T00:00:00Z',
    lastActiveAt: '2026-01-01T00:00:00Z',
    workspacePath,
    userId: 'local',
    metadata: {},
    configuration: {},
    turns: []
  }
}

describe('Conductor instant entry and prewarm', () => {
  beforeEach(() => {
    useOwnedThreadsStore.getState().setRecords([])
    useSpaceStore.setState({ returnTo: null, outside: null, entering: false })
    useUIStore.setState({ activeMainView: 'conversation', pendingProjectThreadOpen: null, pendingThreadCreation: null })
    useThreadStore.getState().resetForeground()
    useConnectionStore.setState({ status: 'disconnected', connectionKey: null, connectionId: null, capabilities: null })
    useWorkspaceProjectsStore.getState().reset()
    activateThreadConversation(null)
  })

  afterEach(() => {
    releaseThreadConnection(CONDUCTOR.threadId)
    cleanup()
  })

  it('switches immediately to the transition shell while first-time creation is pending and cancels if the user navigates away', async () => {
    const ensure = deferred<OwnedThreadRecord>()
    const switchWorkspace = vi.fn(async () => undefined)
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never },
      workspace: { switch: switchWorkspace },
      threadTasks: { ensureOwned: () => ensure.promise }
    })

    useWorkspaceProjectsStore.setState({
      foregroundWorkspacePath: PROJECT_PATH,
      foregroundProjectId: PROJECT_PATH,
      projects: [makeProject(PROJECT_PATH, 'foreground', 'conn-project')],
      chat: makeProject('/chats', 'secondary', 'conn-chats')
    })
    useUIStore.getState().setActiveMainView('agents')
    const stopTracking = startSpaceTracking()

    try {
      const { rerender } = render(
        <LocaleProvider>
          <ConversationPanel workspacePath={PROJECT_PATH} projectKey={PROJECT_PATH} workspaceReady />
        </LocaleProvider>
      )

      act(() => { enterSpace() })

      expect(useUIStore.getState().activeMainView).toBe('conversation')
      expect(useSpaceStore.getState().entering).toBe(true)
      expect(useSpaceStore.getState().returnTo?.location.kind).toBe('agents')
      expect(screen.getByTestId('conductor-transition-shell')).toBeTruthy()

      act(() => { useUIStore.getState().setActiveMainView('skills') })
      await act(async () => { await Promise.resolve() })

      expect(useSpaceStore.getState().entering).toBe(false)

      await act(async () => {
        ensure.resolve(CONDUCTOR)
        await ensure.promise
      })

      expect(switchWorkspace).not.toHaveBeenCalled()
      expect(useUIStore.getState().activeMainView).toBe('skills')

      rerender(
        <LocaleProvider>
          <ConversationPanel workspacePath={PROJECT_PATH} projectKey={PROJECT_PATH} workspaceReady />
        </LocaleProvider>
      )
      expect(screen.queryByTestId('conductor-transition-shell')).toBeNull()
    } finally {
      stopTracking()
    }
  })

  it('starts workspace navigation immediately for an existing conductor without waiting for ensureOwned', async () => {
    const ensure = deferred<OwnedThreadRecord>()
    const switchWorkspace = vi.fn(async () => undefined)
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never },
      workspace: { switch: switchWorkspace },
      threadTasks: { ensureOwned: () => ensure.promise }
    })

    useOwnedThreadsStore.getState().setRecords([CONDUCTOR])
    useWorkspaceProjectsStore.setState({
      foregroundWorkspacePath: PROJECT_PATH,
      foregroundProjectId: PROJECT_PATH,
      projects: [makeProject(PROJECT_PATH, 'foreground', 'conn-project')],
      chat: makeProject('/chats', 'secondary', 'conn-chats')
    })

    act(() => { enterSpace() })

    expect(switchWorkspace).toHaveBeenCalledWith('/chats')
    expect(useUIStore.getState().pendingProjectThreadOpen?.threadId).toBe(CONDUCTOR.threadId)

    ensure.resolve(CONDUCTOR)
    await act(async () => { await ensure.promise })
  })

  it('does not speculatively create a conductor thread when prewarming before first use', () => {
    const ensureOwned = vi.fn(async () => CONDUCTOR)
    const prewarmer = vi.fn(async () => undefined)
    installDesktopApiMock({ threadTasks: { ensureOwned } })
    const unregister = registerConductorPrewarmer(prewarmer)

    try {
      prewarmConductor()
      expect(ensureOwned).not.toHaveBeenCalled()
      expect(prewarmer).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it('prewarms an existing conductor on the secondary Chats connection and opens it warm before Chats thread/list resolves', async () => {
    const chatsThreadList = deferred<{ data: Thread[] }>()
    const conductorThread = makeThread(CONDUCTOR.threadId, '/chats')
    const ensureOwned = vi.fn(async () => CONDUCTOR)
    const sendConnectionRequest = vi.fn(async (connectionKey: string, method: string, _params?: unknown, _timeout?: unknown, options?: { onResponse?: (result: unknown) => void }) => {
      if (connectionKey === '/chats' && method === 'thread/resume') {
        const result = {
          thread: conductorThread,
          currentState: { pendingRequests: [] },
          initialTurnsPage: {
            data: [{
              id: 'turn-1',
              status: 'completed',
              startedAt: '2026-01-01T00:00:00Z',
              items: [{ id: 'item-1', type: 'agentMessage', status: 'completed', text: 'Ready to coordinate.' }]
            }],
            nextCursor: null
          }
        }
        options?.onResponse?.(result)
        return result
      }
      return { threads: [] }
    })

    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never },
      threadTasks: { ensureOwned },
      appServer: {
        sendRequest: vi.fn((method: string) => {
          if (method === 'thread/list') {
            if (useConnectionStore.getState().connectionKey === '/chats') return chatsThreadList.promise as never
            return Promise.resolve({ data: [makeThread('project-thread', PROJECT_PATH)] }) as never
          }
          return Promise.resolve({}) as never
        }),
        sendConnectionRequest: sendConnectionRequest as never
      }
    })

    useOwnedThreadsStore.getState().setRecords([CONDUCTOR])
    useWorkspaceProjectsStore.setState({
      foregroundWorkspacePath: PROJECT_PATH,
      foregroundProjectId: PROJECT_PATH,
      projects: [makeProject(PROJECT_PATH, 'foreground', 'conn-project')],
      chat: makeProject('/chats', 'secondary', 'conn-chats')
    })
    useConnectionStore.setState({
      status: 'connected',
      connectionKey: PROJECT_PATH,
      connectionId: 'conn-project',
      connectionEpoch: 1,
      capabilities: null
    })

    const { result, rerender } = renderHook(
      ({ projectKey }: { projectKey: string }) => {
        const nav = useForegroundThreadNavigation({
          projectKey,
          protocolWorkspacePath: projectKey,
          remoteWorkspace: false,
          locale: 'en'
        })
        const activeThreadId = useThreadStore((s) => s.activeThreadId)
        const threadListProjectKey = useThreadStore((s) => s.threadListProjectKey)
        useDetailPanelLifecycle({
          projectKey,
          workspacePath: projectKey,
          browserWorkspacePath: projectKey,
          threadId: activeThreadId,
          selectionProjectKey: threadListProjectKey,
          welcomeScopeId: 'welcome'
        })
        return nav
      },
      { initialProps: { projectKey: PROJECT_PATH } }
    )

    const unregister = registerConductorPrewarmer(result.current.prewarmThread)
    try {
      await act(async () => {
        prewarmConductor()
        await Promise.resolve()
      })

      expect(ensureOwned).toHaveBeenCalledTimes(1)
      expect(sendConnectionRequest).toHaveBeenCalledWith(
        '/chats',
        'thread/resume',
        expect.objectContaining({ threadId: CONDUCTOR.threadId }),
        undefined,
        expect.objectContaining({ connectionId: 'conn-chats', attachmentOwner: 'warm' })
      )
      expect(useThreadStore.getState().activeThread).toBeNull()
      expect(getThreadConversation(CONDUCTOR.threadId)?.getState().turns).toHaveLength(1)

      act(() => {
        useUIStore.getState().setPendingProjectThreadOpen({
          projectKey: '/chats',
          workspacePath: '/chats',
          threadId: CONDUCTOR.threadId
        })
        useWorkspaceProjectsStore.setState({
          foregroundWorkspacePath: '/chats',
          foregroundProjectId: '/chats',
          projects: [makeProject(PROJECT_PATH, 'secondary', 'conn-project')],
          chat: makeProject('/chats', 'foreground', 'conn-chats')
        })
        useConnectionStore.setState({
          status: 'connected',
          connectionKey: '/chats',
          connectionId: 'conn-chats',
          connectionEpoch: 2,
          capabilities: null
        })
      })

      rerender({ projectKey: '/chats' })

      expect(useThreadStore.getState().activeThreadId).toBe(CONDUCTOR.threadId)
      expect(useThreadStore.getState().activeThread?.id).toBe(CONDUCTOR.threadId)
      expect(useConversationStore.getState().turns).toHaveLength(1)
      expect(sendConnectionRequest.mock.calls.filter(([key, method]) =>
        key === '/chats' && ['thread/resume', 'thread/read', 'thread/turns/list'].includes(method)
      )).toHaveLength(1)
      expect(useDetailPanelStore.getState().currentThreadId).toBe(CONDUCTOR.threadId)
    } finally {
      unregister()
      chatsThreadList.resolve({ data: [conductorThread] })
    }
  })
})
