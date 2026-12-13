import './setupPluginRuntime'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { StartScreenRow } from '../components/settings/panels/StartScreenRow'
import { useForegroundThreadNavigation } from '../hooks/useForegroundThreadNavigation'
import { useConnectionStore } from '../stores/connectionStore'
import { clearStartupRestoredThread } from '../stores/startupSessionRestoreState'
import { useThreadStore } from '../stores/threadStore'
import { releaseThreadState } from '../stores/threadState'
import { finishThreadRestoration } from '../stores/threadRestoration'
import { useToastStore } from '../stores/toastStore'
import { useUIStore } from '../stores/uiStore'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'
import { makeRestoreResult } from './threadRestorationFixtures'

function makeThread(
  id: string,
  workspacePath: string,
  overrides: Partial<Thread> = {}
): Thread {
  return {
    id,
    workspacePath,
    displayName: id,
    status: 'active',
    originChannel: 'dotcraft-desktop',
    userId: 'local',
    metadata: {},
    configuration: { mode: 'agent' },
    createdAt: '2026-12-13T00:00:00Z',
    lastActiveAt: '2026-12-13T00:00:00Z',
    turns: [],
    ...overrides
  }
}

function Harness({ projectKey, protocolWorkspacePath }: { projectKey: string; protocolWorkspacePath: string }) {
  useForegroundThreadNavigation({
    projectKey,
    protocolWorkspacePath,
    remoteWorkspace: false,
    locale: 'en'
  })
  return null
}

function connectForeground(workspacePath: string, capabilities: Record<string, boolean> = {}) {
  useConnectionStore.setState({
    status: 'connected',
    connectionKey: workspacePath,
    connectionId: 'conn-1',
    connectionEpoch: 1,
    capabilities: capabilities as never
  })
}

function resetStores() {
  clearStartupRestoredThread()
  finishThreadRestoration()
  for (const id of ['t-last', 't-archived', 't-hidden', 't-sub', 't-missing', 't-manual', 't-other']) {
    releaseThreadState(id)
  }
  useThreadStore.getState().resetForeground()
  useUIStore.setState({
    activeMainView: 'conversation',
    pendingProjectThreadOpen: null,
    pendingWelcomeTurn: null
  })
  useToastStore.setState({ toasts: [] })
  useConnectionStore.setState({
    status: 'disconnected',
    connectionKey: null,
    connectionId: null,
    connectionEpoch: 0,
    capabilities: null
  })
}

beforeEach(() => {
  resetStores()
})

afterEach(() => {
  resetStores()
  vi.restoreAllMocks()
})

describe('useStartupSessionRestore', () => {
  it('restores the last conversation immediately on foregroundReady without waiting for thread/list', async () => {
    const workspace = '/repo/app'
    let listResolved = false
    let resolveList!: (value: { data: unknown[] }) => void
    const listPromise = new Promise<{ data: unknown[] }>((resolve) => {
      resolveList = (value) => {
        listResolved = true
        resolve(value)
      }
    })
    const restored = makeThread('t-last', workspace)

    const api = installDesktopApiMock({
      initialRestoreLastSession: true,
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'last' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'conversation' as const, threadId: 't-last' }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn((method: string) => {
          if (method === 'thread/list') return listPromise
          return Promise.resolve({})
        }),
        sendConnectionRequest: vi.fn(async (_key: string, method: string, _params: unknown, _timeout: unknown, opts?: { onResponse?: (result: unknown) => void }) => {
          if (method === 'thread/read') return { thread: restored, turnCursor: null }
          if (method === 'thread/resume') {
            const res = makeRestoreResult(restored)
            opts?.onResponse?.(res)
            return res
          }
          return {}
        })
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
    })

    await waitFor(() => {
      expect(useThreadStore.getState().activeThreadId).toBe('t-last')
      expect(useThreadStore.getState().activeThread?.id).toBe('t-last')
    })

    expect(listResolved).toBe(false)
    expect(api.settings.set).not.toHaveBeenCalled()

    resolveList({ data: [restored] })
    await act(async () => { await Promise.resolve() })
  })

  it('silently falls back to New Chat and clears target when restored thread is missing (-32010)', async () => {
    const workspace = '/repo/app'
    const api = installDesktopApiMock({
      initialRestoreLastSession: true,
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'last' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'conversation' as const, threadId: 't-missing' }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn(async (method: string) => (method === 'thread/list' ? { data: [] } : {})),
        sendConnectionRequest: vi.fn(async (_key: string, method: string) => {
          if (method === 'thread/resume') {
            const err = Object.assign(new Error('Thread not found'), { rpcCode: -32010 })
            throw err
          }
          return { thread: makeThread('t-missing', workspace), turnCursor: null }
        })
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
    })

    await waitFor(() => {
      expect(useThreadStore.getState().activeThreadId).toBeNull()
      expect(api.settings.set).toHaveBeenCalledWith({ lastSessionTarget: null })
    })
    expect(useThreadStore.getState().activeThreadLoadError).toBeNull()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('silently falls back to New Chat when restored thread is archived', async () => {
    const workspace = '/repo/app'
    const archived = makeThread('t-archived', workspace, { status: 'archived' })
    const api = installDesktopApiMock({
      initialRestoreLastSession: true,
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'last' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'conversation' as const, threadId: 't-archived' }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn(async (method: string) => (method === 'thread/list' ? { data: [] } : {})),
        sendConnectionRequest: vi.fn(async (_key: string, method: string, _params: unknown, _timeout: unknown, opts?: { onResponse?: (result: unknown) => void }) => {
          if (method === 'thread/read') return { thread: archived, turnCursor: null }
          if (method === 'thread/resume') {
            const res = makeRestoreResult(archived)
            opts?.onResponse?.(res)
            return res
          }
          return {}
        })
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
    })

    await waitFor(() => {
      expect(useThreadStore.getState().activeThreadId).toBeNull()
      expect(api.settings.set).toHaveBeenCalledWith({ lastSessionTarget: null })
    })
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('skips restore when startScreen is newChat or projectKey mismatches', async () => {
    const workspace = '/repo/app'
    installDesktopApiMock({
      initialRestoreLastSession: true,
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'newChat' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'conversation' as const, threadId: 't-last' }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn(async () => ({ data: [] })),
        sendConnectionRequest: vi.fn(async () => ({}))
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
      await Promise.resolve()
    })

    expect(useThreadStore.getState().activeThreadId).toBeNull()
  })

  it('restores built-in main views and persists active thread / clears on New Chat only when focused', async () => {
    const workspace = '/repo/app'
    let emitVisibility: ((state: { minimized: boolean; visible: boolean; focused: boolean }) => void) | undefined
    const active = makeThread('t-manual', workspace)

    const api = installDesktopApiMock({
      initialRestoreLastSession: true,
      window: {
        onVisibilityChanged: vi.fn((cb) => {
          emitVisibility = cb
          return () => {}
        }),
        getVisibilityState: vi.fn(async () => ({ minimized: false, visible: true, focused: true }))
      },
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'last' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'skills' as const }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn(async (method: string) => (method === 'thread/list' ? { data: [active] } : {})),
        sendConnectionRequest: vi.fn(async (_key: string, method: string, _params: unknown, _timeout: unknown, opts?: { onResponse?: (result: unknown) => void }) => {
          if (method === 'thread/read') return { thread: active, turnCursor: null }
          if (method === 'thread/resume') {
            const res = makeRestoreResult(active)
            opts?.onResponse?.(res)
            return res
          }
          return {}
        })
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
    })

    await waitFor(() => {
      expect(useUIStore.getState().activeMainView).toBe('skills')
    })

    await act(async () => {
      useUIStore.getState().setActiveMainView('conversation')
      useThreadStore.getState().setActiveThreadId('t-manual')
    })

    await waitFor(() => {
      expect(api.settings.set).toHaveBeenCalledWith({
        lastSessionTarget: { projectKey: workspace, mainView: 'conversation', threadId: 't-manual' }
      })
    })

    vi.mocked(api.settings.set).mockClear()
    await act(async () => {
      emitVisibility?.({ minimized: false, visible: true, focused: false })
      useThreadStore.getState().setActiveThreadId(null)
    })
    expect(api.settings.set).not.toHaveBeenCalled()

    await act(async () => {
      emitVisibility?.({ minimized: false, visible: true, focused: true })
    })
    await waitFor(() => {
      expect(api.settings.set).toHaveBeenCalledWith({ lastSessionTarget: null })
    })
  })

  it('does not pull the user back when a manual switch supersedes an in-flight startup restore', async () => {
    const workspace = '/repo/app'
    let rejectOldResume!: (err: unknown) => void
    const oldResume = new Promise<never>((_resolve, reject) => { rejectOldResume = reject })
    const manual = makeThread('t-manual', workspace)

    const api = installDesktopApiMock({
      initialRestoreLastSession: true,
      settings: {
        get: vi.fn(async () => ({
          startScreen: 'last' as const,
          lastSessionTarget: { projectKey: workspace, mainView: 'conversation' as const, threadId: 't-missing' }
        })),
        set: vi.fn(async () => {})
      },
      appServer: {
        sendRequest: vi.fn(async (method: string) => (method === 'thread/list' ? { data: [manual] } : {})),
        sendConnectionRequest: vi.fn((_key: string, method: string, params: Record<string, unknown>, _timeout: unknown, opts?: { onResponse?: (result: unknown) => void }) => {
          if (method === 'thread/resume' && params.threadId === 't-missing') return oldResume
          if (method === 'thread/read' && params.threadId === 't-manual') {
            return Promise.resolve({ thread: manual, turnCursor: null })
          }
          if (method === 'thread/resume' && params.threadId === 't-manual') {
            const res = makeRestoreResult(manual)
            opts?.onResponse?.(res)
            return Promise.resolve(res)
          }
          return Promise.resolve({ thread: makeThread(String(params.threadId), workspace), turnCursor: null })
        })
      }
    })

    render(<Harness projectKey={workspace} protocolWorkspacePath={workspace} />)
    await act(async () => {
      connectForeground(workspace)
    })

    await waitFor(() => {
      expect(useThreadStore.getState().activeThreadId).toBe('t-missing')
    })

    await act(async () => {
      useThreadStore.getState().setActiveThreadId('t-manual')
    })

    await waitFor(() => {
      expect(useThreadStore.getState().activeThread?.id).toBe('t-manual')
    })

    await act(async () => {
      rejectOldResume(Object.assign(new Error('Not found'), { rpcCode: -32010 }))
      await Promise.resolve()
    })

    expect(useThreadStore.getState().activeThreadId).toBe('t-manual')
    expect(api.settings.set).toHaveBeenCalledWith({
      lastSessionTarget: { projectKey: workspace, mainView: 'conversation', threadId: 't-manual' }
    })
  })
})

describe('StartScreenRow', () => {
  it('loads current startScreen setting and persists changes', async () => {
    const api = installDesktopApiMock({
      settings: {
        get: vi.fn(async () => ({ startScreen: 'last' as const })),
        set: vi.fn(async () => {})
      }
    })

    render(
      <LocaleProvider initialLocale="en">
        <StartScreenRow />
      </LocaleProvider>
    )

    const trigger = await screen.findByRole('combobox', { name: 'Start screen' })
    expect(trigger).toHaveTextContent('Last item')

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('option', { name: 'New chat' }))
    await waitFor(() => {
      expect(api.settings.set).toHaveBeenCalledWith({ startScreen: 'newChat' })
    })
  })
})
