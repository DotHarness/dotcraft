// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ForgePullSummary } from '../../shared/forgeReferences'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { SpaceUsageSection } from '../components/conductor/SpaceUsageSection'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useUsageConnectionStore } from '../stores/usageConnectionStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

afterEach(() => {
  cleanup()
  useWorkspaceProjectsStore.getState().reset()
  useUsageConnectionStore.setState({ capable: null })
  useLinkedChatsStore.setState({ byParent: {} })
})

const record: OwnedThreadRecord = {
  pluginId: 'conductor', key: 'space:release', space: 'conductor', title: 'Release',
  threadId: 'release', workspacePath: '/chats', fingerprint: ''
}

const project = {
  path: '/one', name: 'One', state: 'secondary' as const, running: true,
  loaded: true, threadCount: 0, threads: [], pinned: false
}

function renderUsage(threads: unknown[], getThreadPulls: (id: string, connection: string) => Promise<ForgePullSummary[]>) {
  installDesktopApiMock({
    initialLocale: 'en',
    appServer: {
      getUsageConnection: async () => ({ connectionKey: 'local-chats', usageTelemetry: true }),
      sendConnectionRequest: vi.fn(async (_key: string, method: string) => method === 'usage/threads'
        ? { threads } : { unit: 'tokens', groupBy: 'tokenType', days: [], series: [] })
    },
    threadTasks: { linkedChats: async () => [{
      projectId: 'remote:ssh:one', workspacePath: '/one', threadId: 'same',
      projectName: 'Remote', title: 'Remote', status: 'running', createdAt: ''
    }] },
    forge: { getThreadPulls }
  })
  render(<LocaleProvider loadSettings={false}><SpaceUsageSection record={record} onOpenChat={vi.fn()} /></LocaleProvider>)
}

function figure(label: string) {
  return screen.getByText(label, { selector: 'dt' }).parentElement!.querySelector('dd')!.textContent
}

it('counts pulls and lines by local usage row even without a follow link', async () => {
  const threads = [
    { threadId: 'same', workspacePath: '/one/', title: 'First', totalTokens: 120, archived: true },
    { threadId: 'same', workspacePath: '/two', title: 'Second', totalTokens: 100, archived: false }
  ]
  const pull = {
    kind: 'pull', provider: 'github', host: 'forge.example', path: 'team/app', number: 1,
    state: 'merged', additions: 10, deletions: 4
  } as ForgePullSummary
  const getThreadPulls = vi.fn(async (_id: string, connection: string) => connection === 'one'
    ? [pull, { ...pull, number: 3, state: 'closed' as const }]
    : [pull, { ...pull, number: 2 }])
  useWorkspaceProjectsStore.setState({ projects: [
    { ...project, kind: 'remote', projectId: 'remote:ssh:one', connectionKey: 'remote' },
    { ...project, kind: 'local', projectId: '/one', connectionKey: 'one' },
    { ...project, kind: 'local', path: '/two', projectId: '/two', connectionKey: 'two' }
  ] })

  renderUsage(threads, getThreadPulls)

  expect(await screen.findByText('+20')).toBeTruthy()
  expect(screen.getByText('-8')).toBeTruthy()
  expect(within(screen.getByRole('row', { name: /First/ })).getByRole('cell', { name: '1' })).toBeTruthy()
  expect(within(screen.getByRole('row', { name: /Second/ })).getByRole('cell', { name: '2' })).toBeTruthy()
  expect(getThreadPulls).not.toHaveBeenCalledWith('same', 'remote')
})

it('distinguishes missing pull data for a stopped project from a confirmed zero after reconnect', async () => {
  const local = { ...project, kind: 'local' as const, projectId: '/one' }
  useWorkspaceProjectsStore.setState({ projects: [{ ...local, loaded: false, running: false, state: 'cold', connectionKey: 'reconnected' }] })
  const pending = Promise.withResolvers<ForgePullSummary[]>()
  const getThreadPulls = vi.fn(() => pending.promise)
  renderUsage([{ threadId: 'old', workspacePath: '/one', title: 'Archived', totalTokens: 10, archived: true }], getThreadPulls)
  await screen.findByRole('row', { name: /Archived/ })
  expect(figure('Pull requests')).toBe('—')
  expect(figure('Code changes')).toBe('—')
  expect(getThreadPulls).not.toHaveBeenCalled()

  act(() => useWorkspaceProjectsStore.setState({ projects: [{ ...local, connectionKey: 'reconnected' }] }))
  await waitFor(() => expect(getThreadPulls).toHaveBeenCalledWith('old', 'reconnected'))
  expect(figure('Pull requests')).toBe('—')
  await act(async () => pending.resolve([]))
  await waitFor(() => expect(figure('Pull requests')).toBe('0'))
  expect(figure('Code changes')).toBe('0')
})

it('excludes unlinked running and waiting chats until their project reports them idle', async () => {
  const update = (runtime: object) => useWorkspaceProjectsStore.setState({ projects: [{
    ...project, kind: 'local', projectId: '/one', connectionKey: 'active', threads: [{ id: 'worker', runtime }]
  }] })
  update({ running: true })
  renderUsage([{ threadId: 'worker', workspacePath: '/one', title: 'Worker', totalTokens: 10 }], async () => [])
  await screen.findByRole('row', { name: /Worker/ })
  expect(figure('Chats done')).toBe('0')
  act(() => update({ waitingOnApproval: true }))
  expect(figure('Chats done')).toBe('0')
  act(() => update({ running: false }))
  expect(figure('Chats done')).toBe('1')
})
