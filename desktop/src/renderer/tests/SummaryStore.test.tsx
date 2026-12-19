import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SummaryAside } from '../components/conversation/summary/SummaryAside'
import { disposeSummaryFeeds, SUMMARY_IDLE_FEED_LIMIT, useRunningWork, useSummaryState } from '../components/conversation/summary/store'
import { desktopSummaryServices, type SummaryServices } from '../components/conversation/summary/summaryServices'
import { resetView } from '../components/conversation/summary/view'
import { LocaleProvider } from '../contexts/LocaleContext'
import { createThreadConversation, releaseThreadConversation, useConversationStore } from '../stores/conversationStore'
import { applyThreadHistoryHead, prepareThreadHistory, releaseThreadHistory } from '../stores/threadHistoryStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'

function createHost() {
  const notifications = new Map<string, (params: unknown) => void>()
  const request = vi.fn(async (method: string) => {
    if (method === 'thread/turns/list') return { data: [], nextCursor: null }
    return {}
  })
  const services = {
    subagents: { list: () => [], onChange: () => () => undefined },
    appServer: {
      request, connectionKey: () => 'connection', onConnectionChange: () => () => undefined,
      onNotification(method: string, listener: (params: unknown) => void) {
        notifications.set(method, listener)
        return () => notifications.delete(method)
      }
    }
  } as unknown as SummaryServices
  return { services, request, notify: (method: string, params: unknown) => notifications.get(method)?.(params) }
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 5; index += 1) await Promise.resolve()
  })
}

afterEach(() => {
  cleanup()
  disposeSummaryFeeds()
  resetView()
  releaseThreadConversation('thread-seeded')
  releaseThreadHistory('thread-seeded')
  useConversationStore.getState().setWorkspacePath('')
  useWorkspaceProjectsStore.getState().reset()
})

describe('Summary feed cache', () => {
  it('shows the loaded state at once when the Summary reopens, without reading the thread again', async () => {
    const { services, request } = createHost()
    const first = renderHook(() => useSummaryState(services, 'thread-1'))
    await settle()
    expect(first.result.current?.ready).toBe(true)
    const reads = request.mock.calls.length
    first.unmount()

    const second = renderHook(() => useSummaryState(services, 'thread-1'))
    expect(second.result.current?.ready).toBe(true)
    await settle()
    expect(request.mock.calls.slice(reads).map(([method]) => method)).toEqual(['terminal/list', 'workflow/run/list', 'backgroundTask/list'])
    second.unmount()
  })

  it('stops the least recently used hidden feeds beyond the limit', async () => {
    const { services, request } = createHost()
    const threadIds = Array.from({ length: SUMMARY_IDLE_FEED_LIMIT + 1 }, (_, index) => `thread-${index}`)
    for (const threadId of threadIds) renderHook(() => useSummaryState(services, threadId)).unmount()
    await settle()
    const reads = request.mock.calls.length

    const oldest = threadIds[0]
    const newest = threadIds[threadIds.length - 1]
    renderHook(() => useSummaryState(services, oldest)).unmount()
    renderHook(() => useSummaryState(services, newest)).unmount()
    await settle()
    const reread = request.mock.calls.slice(reads)
      .filter(([method]) => method === 'thread/read')
      .map(([, params]) => (params as { threadId?: string }).threadId)
    expect(new Set(reread)).toEqual(new Set([oldest]))
  })

  it('reconciles cached terminals on reopen even while a badge keeps the feed subscribed', async () => {
    const { services, request } = createHost()
    let terminals = [{ sessionId: 'npx', threadId: 'thread-1', turnId: 't1', status: 'running', isBackground: true }]
    request.mockImplementation(async (method) => method === 'terminal/list' ? { terminals } : {})
    const badge = renderHook(() => useRunningWork(services, 'thread-1', true).total)
    const first = renderHook(() => useSummaryState(services, 'thread-1'))
    await settle()
    expect(badge.result.current).toBe(1)
    first.unmount()
    terminals = []
    const second = renderHook(() => useSummaryState(services, 'thread-1'))
    await settle()
    expect(second.result.current!.terminals).toEqual([])
    expect(badge.result.current).toBe(0)
  })

  it('counts running shells only while the turn runs', async () => {
    const { services, request } = createHost()
    request.mockImplementation(async (method) => {
      if (method === 'terminal/list') return {
        terminals: [{ sessionId: 'dev-server', threadId: 'thread-1', turnId: 't1', status: 'running', isBackground: true }]
      }
      return {}
    })
    const running = renderHook(() => useRunningWork(services, 'thread-1', true).total)
    const ended = renderHook(() => useRunningWork(services, 'thread-1', false).total)
    await settle()
    expect(running.result.current).toBe(1)
    expect(ended.result.current).toBe(0)
  })

  it('counts running custom background tasks even after the turn ends', async () => {
    const { services, request } = createHost()
    request.mockImplementation(async (method) => {
      if (method === 'backgroundTask/list') return {
        tasks: [{
          taskId: 'job_1', kind: 'job', displayName: 'Job',
          ownerThreadId: 'thread-1', label: 'Build bundle', status: 'running'
        }]
      }
      return {}
    })
    const idle = renderHook(() => useRunningWork(services, 'thread-1', false))
    await settle()
    expect(idle.result.current).toEqual({ total: 1, subagents: 0, others: 1, othersKind: 'task' })
  })

  it('keeps worktree updates live and isolates cached threads by the Main-owned connection key', async () => {
    const { services, request, notify } = createHost()
    useWorkspaceProjectsStore.setState({ foregroundProjectId: 'project-a' })
    useConversationStore.getState().setWorkspacePath('/checkout')
    services.appServer.connectionKey = desktopSummaryServices.appServer.connectionKey
    services.appServer.onConnectionChange = desktopSummaryServices.appServer.onConnectionChange
    request.mockImplementation(async (method) => {
      if (method === 'terminal/list') return {
        terminals: [{ sessionId: services.appServer.connectionKey(), threadId: 'thread-1', status: 'running', isBackground: true }]
      }
      const workflow = { runId: 'run-1', threadId: 'thread-1', name: services.appServer.connectionKey(), status: 'running' }
      if (method === 'workflow/run/list') return { runs: [workflow] }
      if (method === 'workflow/run/read') return { run: workflow }
      return {}
    })
    const first = renderHook(() => useSummaryState(services, 'thread-1'))
    await settle()
    expect(first.result.current!.terminals[0].sessionId).toBe('project-a')

    await act(async () => {
      useConversationStore.getState().setWorkspacePath('/checkout-worktree')
      notify('terminal/completed', { terminal: { sessionId: 'project-a', threadId: 'thread-1', status: 'completed' } })
    })
    expect(first.result.current!.terminals).toEqual([])
    first.unmount()
    const cached = renderHook(() => ({
      state: useSummaryState(services, 'thread-1'),
      count: useRunningWork(services, 'thread-1', true).total
    }))
    expect(cached.result.current.state!.ready).toBe(true)
    await settle()
    expect(cached.result.current.state!.terminals).toEqual([])
    expect(request.mock.calls.filter(([method]) => method === 'thread/turns/list')).toHaveLength(1)
    await act(async () => {
      useWorkspaceProjectsStore.setState({ foregroundProjectId: 'project-b' })
    })
    await settle()
    expect(cached.result.current.state!.terminals.map((entry) => entry.sessionId)).toEqual(['project-b'])
    expect(cached.result.current.state!.workflows.map((entry) => entry.name)).toEqual(['project-b'])
    expect(cached.result.current.count).toBe(2)
    cached.unmount()
  })

  it('keeps cached feeds across workspace switches and reads them synchronously on return', async () => {
    const { services, request } = createHost()
    useWorkspaceProjectsStore.setState({ foregroundProjectId: 'project-a' })
    services.appServer.connectionKey = desktopSummaryServices.appServer.connectionKey
    services.appServer.onConnectionChange = desktopSummaryServices.appServer.onConnectionChange

    const view = renderHook(
      ({ threadId }) => useSummaryState(services, threadId),
      { initialProps: { threadId: 'thread-a' } }
    )
    await settle()
    expect(view.result.current?.ready).toBe(true)

    await act(async () => {
      useWorkspaceProjectsStore.setState({ foregroundProjectId: 'project-b' })
      view.rerender({ threadId: 'thread-b' })
    })
    await settle()
    expect(view.result.current?.ready).toBe(true)

    const readsBeforeReturn = request.mock.calls.length
    act(() => {
      useWorkspaceProjectsStore.setState({ foregroundProjectId: 'project-a' })
      view.rerender({ threadId: 'thread-a' })
    })
    expect(view.result.current?.ready).toBe(true)
    await settle()

    const methodsAfterReturn = request.mock.calls.slice(readsBeforeReturn).map(([method]) => method)
    expect(methodsAfterReturn).not.toContain('thread/turns/list')
    expect(methodsAfterReturn).not.toContain('thread/read')
    expect(methodsAfterReturn).not.toContain('automation/list')
    view.unmount()
  })

  it('evicts only the disconnected workspace feed when a scoped connection drops', async () => {
    const scopeListeners = new Map<string, Set<(connected: boolean) => void>>()
    const connectedByScope = new Map<string, boolean>([['conn-a', true], ['conn-b', true]])
    const scopeOfThread = new Map<string, string>([['thread-a', 'conn-a'], ['thread-b', 'conn-b']])
    const request = vi.fn(async (method: string) => {
      if (method === 'thread/turns/list') return { data: [], nextCursor: null }
      return {}
    })

    const createScoped = (scope: string) => ({
      connectionKey: () => (connectedByScope.get(scope) ? scope : ''),
      onConnectionChange(listener: (connected: boolean) => void) {
        const set = scopeListeners.get(scope) ?? new Set()
        set.add(listener)
        scopeListeners.set(scope, set)
        return () => { set.delete(listener) }
      },
      request,
      onNotification: () => () => undefined,
      dispose: () => undefined
    })

    const services = {
      subagents: { list: () => [], onChange: () => () => undefined },
      appServer: {
        connectionKey: (threadId?: string) => (threadId ? scopeOfThread.get(threadId) ?? 'conn-a' : 'conn-a'),
        forThread: (threadId: string) => createScoped(scopeOfThread.get(threadId) ?? 'conn-a'),
        onConnectionChange: () => () => undefined,
        request,
        onNotification: () => () => undefined
      }
    } as unknown as SummaryServices

    const firstA = renderHook(() => useSummaryState(services, 'thread-a'))
    const firstB = renderHook(() => useSummaryState(services, 'thread-b'))
    await settle()
    firstA.unmount()
    firstB.unmount()

    const readsBeforeDisconnect = request.mock.calls.length
    connectedByScope.set('conn-a', false)
    for (const listener of scopeListeners.get('conn-a') ?? []) listener(false)
    connectedByScope.set('conn-a', true)

    const secondB = renderHook(() => useSummaryState(services, 'thread-b'))
    expect(secondB.result.current?.ready).toBe(true)
    const secondA = renderHook(() => useSummaryState(services, 'thread-a'))
    expect(secondA.result.current?.ready).toBe(false)
    await settle()

    const rereadThreads = request.mock.calls.slice(readsBeforeDisconnect)
      .filter(([method]) => method === 'thread/read')
      .map(([, params]) => (params as { threadId?: string }).threadId)
    expect(rereadThreads).toEqual(['thread-a'])
    secondA.unmount()
    secondB.unmount()
  })

  it('renders locally seeded Plan and Sources immediately before RPCs resolve and keeps Environment actions cached across workspace switches', async () => {
    const conversation = createThreadConversation('thread-seeded')
    prepareThreadHistory('thread-seeded')
    conversation.setState({
      plan: {
        title: 'Ship summary cache',
        overview: '',
        content: '',
        intro: '',
        todos: [{ id: '1', content: 'Cache feeds', status: 'completed' }, { id: '2', content: 'Verify', status: 'in_progress' }]
      },
      turns: [{
        id: 'turn-1',
        threadId: 'thread-seeded',
        status: 'completed',
        startedAt: '2026-12-18T00:00:00Z',
        items: [{
          id: 'u1',
          type: 'userMessage',
          status: 'completed',
          createdAt: '2026-12-18T00:00:00Z',
          nativeInputParts: [{ type: 'fileRef', path: '/repo-a/README.md' }]
        }]
      }]
    })
    applyThreadHistoryHead('thread-seeded', [{ id: 'turn-1' }], null)

    const pendingRpc = new Promise<Record<string, unknown>>(() => undefined)
    let holdRepoAList = false
    const listProjectActions = vi.fn((workspacePath: string) => {
      if (workspacePath === '/repo-a' && holdRepoAList) {
        return new Promise<never>(() => undefined)
      }
      return Promise.resolve({
        selectedEnvironmentId: `env-${workspacePath}`,
        environments: [{
          id: `env-${workspacePath}`,
          name: workspacePath === '/repo-a' ? 'Alpha' : 'Beta',
          path: workspacePath,
          actions: [{
            id: 'run',
            name: workspacePath === '/repo-a' ? 'Start Alpha' : 'Start Beta',
            icon: 'run' as const
          }]
        }]
      })
    })

    const services = {
      ...desktopSummaryServices,
      appServer: {
        connectionKey: () => 'conn-local',
        onConnectionChange: () => () => undefined,
        request: vi.fn((method: string) => {
          if (method === 'terminal/list' || method === 'workflow/run/list' || method === 'backgroundTask/list') {
            return pendingRpc
          }
          return Promise.resolve({})
        }),
        onNotification: () => () => undefined
      },
      subagents: { list: () => [], onChange: () => () => undefined },
      projectActions: {
        list: listProjectActions,
        onChange: () => () => undefined,
        select: vi.fn(async () => undefined),
        run: vi.fn(async () => undefined),
        openTerminal: vi.fn(async () => undefined),
        promptAddAction: vi.fn(async () => null),
        openSettings: vi.fn(async () => undefined)
      },
      environmentSetup: {
        agentAvailable: () => false,
        onAgentAvailableChange: () => () => undefined,
        setUpWithAgent: vi.fn(async () => undefined),
        setUpManually: vi.fn(async () => undefined),
        tipDismissed: () => true,
        onTipDismissedChange: () => () => undefined,
        dismissTip: vi.fn()
      },
      worktrees: {
        environment: () => null,
        onEnvironmentChange: () => () => undefined,
        setEnvironment: vi.fn(async () => undefined)
      },
      context: {
        state: () => ({ usage: null, running: false, canCompact: false, window: null }),
        onChange: () => () => undefined,
        compact: vi.fn(async () => undefined),
        setWindow: vi.fn(async () => undefined)
      },
      changesReview: {
        watch: () => () => undefined
      },
      workspaces: {
        readImageAttachment: vi.fn(async () => ''),
        roots: (workspacePath: string) => [workspacePath]
      }
    } as unknown as SummaryServices

    const aside = (threadId: string, workspacePath: string) => (
      <LocaleProvider loadSettings={false}>
        <SummaryAside
          services={services}
          context={{
            threadId,
            workspacePath,
            busy: false,
            layout: 'gutter',
            pin: () => () => undefined
          }}
        />
      </LocaleProvider>
    )

    const { container, rerender } = render(aside('thread-seeded', '/repo-a'))
    const panelNode = container.querySelector('.conversation-summary')
    expect(panelNode).toBeTruthy()
    expect(screen.getByText('Ship summary cache')).toBeTruthy()
    expect(screen.getByText('README.md')).toBeTruthy()

    await settle()
    expect(screen.getByRole('button', { name: 'Run: Start Alpha' })).toBeTruthy()

    rerender(aside('thread-other', '/repo-b'))
    expect(container.querySelector('.conversation-summary')).toBe(panelNode)
    await settle()
    expect(screen.getByRole('button', { name: 'Run: Start Beta' })).toBeTruthy()

    holdRepoAList = true
    rerender(aside('thread-seeded', '/repo-a'))
    expect(container.querySelector('.conversation-summary')).toBe(panelNode)
    expect(screen.getByRole('button', { name: 'Run: Start Alpha' })).toBeTruthy()
    expect(screen.getByText('Ship summary cache')).toBeTruthy()
    await settle()
  })
})
