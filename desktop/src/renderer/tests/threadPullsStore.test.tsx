import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RawNotificationPayload } from '../../shared/appServerBoundary'
import { forgePullKey, type ForgePullSummary } from '../../shared/forgeReferences'
import type { RemovedThreadPulls } from '../../shared/threadPulls'
import type { AutoFixViews } from '../../shared/pullRequestAutoFix'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { useAutoFixWaiting, usePullAutoFix } from '../stores/pullRequestAutoFixStore'
import { useThreadPulls } from '../stores/threadPulls'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

const first = { provider: 'github', host: 'github.com', path: 'example/app', kind: 'pull', number: 84, state: 'open' } as ForgePullSummary
const second = { ...first, path: 'example/api' }
const setEnabled = vi.fn(async () => {})
let changedCheckouts: (threadId: string) => void
let publishRemoved: (removed: RemovedThreadPulls) => void
let publish: (views: AutoFixViews) => void
let notify: (event: RawNotificationPayload) => void
const getThreadPulls = vi.fn(async () => [first, second])

function install() {
  installDesktopApiMock({
    forge: { getThreadPulls, onThreadPullCheckoutsChanged: callback => {
      changedCheckouts = callback
      return () => undefined
    }, onRemovedThreadPullsChanged: callback => {
      publishRemoved = callback
      return () => undefined
    } },
    appServer: { onNotificationRaw: callback => {
      notify = callback
      return () => undefined
    } },
    pullWatches: {
      setEnabled,
      inspect: async () => ({ kind: 'off' }),
      onChanged: callback => {
        publish = callback
        return () => undefined
      }
    }
  })
}

afterEach(() => {
  cleanup()
  useConnectionStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
})

it('shares a child lookup, updates it when that chat ends a turn, and ignores unrelated connections', async () => {
  install()
  useConnectionStore.setState({ connectionKey: 'home' })
  useWorkspaceProjectsStore.setState({ projects: [{
    projectId: 'child', path: '/child', name: 'Child', kind: 'local', state: 'secondary', connectionKey: 'secondary',
    connectionId: 'id', threadCount: 1, threads: [], pinned: false, loaded: true, running: true
  }] })
  const { result } = renderHook(() => [useThreadPulls('linked', 'child'), useThreadPulls('linked', 'child')])
  await waitFor(() => expect(result.current).toEqual([[first, second], [first, second]]))
  expect(getThreadPulls).toHaveBeenCalledExactlyOnceWith('linked', 'secondary')
  const event = { method: 'turn/completed', params: { turn: { threadId: 'linked' } } }
  await act(async () => notify({ ...event, connectionKey: 'home' }))
  expect(getThreadPulls).toHaveBeenCalledTimes(1)
  getThreadPulls.mockResolvedValueOnce([second])
  await act(async () => notify({ ...event, connectionKey: 'secondary' }))
  expect(result.current).toEqual([[second], [second]])
  await act(async () => useWorkspaceProjectsStore.setState(state => ({
    projects: state.projects.map(project => ({ ...project, secondaryFolders: ['/added'] }))
  })))
  expect(getThreadPulls).toHaveBeenCalledTimes(3)
  expect(result.current).toEqual([[first, second], [first, second]])
  act(() => publishRemoved({ linked: [forgePullKey(first)], other: [forgePullKey(second)] }))
  expect(result.current).toEqual([[second], [second]])
  act(() => publishRemoved({}))
  expect(result.current).toEqual([[first, second], [first, second]])
})

it('refreshes empty results only for the thread whose eligible checkouts changed', async () => {
  install()
  useConnectionStore.setState({ connectionKey: 'home' })
  getThreadPulls.mockClear().mockResolvedValueOnce([])
  const { result } = renderHook(() => useThreadPulls('empty'))
  await waitFor(() => expect(getThreadPulls).toHaveBeenCalledExactlyOnceWith('empty', 'home'))
  await act(async () => changedCheckouts('other'))
  expect(result.current).toEqual([])
  expect(getThreadPulls).toHaveBeenCalledTimes(1)
  await act(async () => changedCheckouts('empty'))
  expect(result.current).toEqual([first, second])
})

it('routes same-number toggles independently and aggregates waiting across all watches', async () => {
  install()
  const { result } = renderHook(() => ({
    a: usePullAutoFix('thread', first, '/main'),
    b: usePullAutoFix('thread', second, '/main'),
    waiting: useAutoFixWaiting('thread')
  }), { wrapper: ({ children }) => <LocaleProvider loadSettings={false}>{children}</LocaleProvider> })
  await waitFor(() => expect(result.current.b.view?.kind).toBe('off'))
  act(() => publish({ thread: [{ pull: first, progress: { state: 'waiting', reason: 'question' } }] }))
  expect(result.current.waiting).toBe(true)
  result.current.b.toggle()
  expect(setEnabled).toHaveBeenCalledWith({ threadId: 'thread', workspacePath: '/main', pull: expect.objectContaining({ path: second.path }), enabled: true })
  act(() => publish({ thread: [
    { pull: first, progress: { state: 'passing' } }, { pull: second, progress: { state: 'paused', reason: 'noPush' } }
  ] }))
  expect(result.current.waiting).toBe(true)
  result.current.a.toggle()
  expect(setEnabled).toHaveBeenLastCalledWith({ threadId: 'thread', workspacePath: '/main', pull: expect.objectContaining({ path: first.path }), enabled: false })
  await act(async () => publish({ thread: [{ pull: second, progress: { state: 'checking' } }] }))
  expect(result.current.waiting).toBe(false)
  expect(result.current.a.view?.kind).toBe('off')
  expect(result.current.b.view?.kind).toBe('on')
})
