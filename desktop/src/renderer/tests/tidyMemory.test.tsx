import { act, renderHook, waitFor } from '@testing-library/react'
import type { JSX, ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import type { MemoryProject } from '../components/memory/data/memoryProjects'
import { useTidyMemory } from '../components/memory/journal/useTidyMemory'
import { useToastStore } from '../stores/toastStore'
import { installDesktopApiMock } from './desktopApiMock'

const project = (key: string): MemoryProject => ({
  key,
  summary: { projectId: key, kind: 'local', path: `/work/${key}`, name: key, state: 'secondary', running: true, loaded: true, threadCount: 0, threads: [], pinned: false },
  foreground: false,
  computer: 'local',
  readsPersonal: false,
  dreams: true,
  scope: { projectKey: key, connectionKey: key, connectionId: `${key}-1` }
})

const status = (running: boolean, lastStatus: string, message?: string) =>
  ({ enabled: true, running, activeDreamStoreId: null, lastRun: { id: 'run', status: lastStatus, message } })

const wrapper = ({ children }: { children: ReactNode }): JSX.Element => <LocaleProvider loadSettings={false}>{children}</LocaleProvider>
const projects = [project('app'), project('docs')]
const sendConnectionRequest = vi.fn()

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  sendConnectionRequest.mockReset()
  installDesktopApiMock({ appServer: { sendConnectionRequest, onNotificationRaw: () => () => undefined } })
})

it('reports one outcome for several projects, naming the one that failed', async () => {
  let docsRunning = true
  sendConnectionRequest.mockImplementation(async (key: string, method: string) => {
    if (method === 'dreams/run') return key === 'app' ? status(false, 'failed', 'No model') : status(true, 'running')
    return status(key === 'docs' && docsRunning && sendConnectionRequest.mock.calls.some(([, sent]) => sent === 'dreams/run'), 'succeeded')
  })
  const settled = vi.fn()
  const { result } = renderHook(() => useTidyMemory(projects, settled), { wrapper })
  await waitFor(() => expect(result.current.isEnabled('docs')).toBe(true))

  await act(() => result.current.run(['app', 'docs']))
  expect(result.current.isRunning('docs')).toBe(true)
  expect(useToastStore.getState().toasts).toHaveLength(0)

  docsRunning = false
  await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1), { timeout: 4000 })
  expect(useToastStore.getState().toasts[0]).toMatchObject({ type: 'error', description: expect.stringContaining('app') })
  expect(settled.mock.calls.map(([key]) => key).sort()).toEqual(['app', 'docs'])
})

it('runs only in the projects it is given', async () => {
  sendConnectionRequest.mockResolvedValue(status(false, 'succeeded'))
  const { result } = renderHook(() => useTidyMemory(projects, () => undefined), { wrapper })
  await act(() => result.current.run(['docs']))
  expect(sendConnectionRequest.mock.calls.filter(([, method]) => method === 'dreams/run').map(([key]) => key)).toEqual(['docs'])
})
