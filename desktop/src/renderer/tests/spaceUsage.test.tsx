// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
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

it('counts pulls and lines by local usage row even without a follow link', async () => {
  const record: OwnedThreadRecord = {
    pluginId: 'conductor', key: 'space:release', space: 'conductor', title: 'Release',
    threadId: 'release', workspacePath: '/chats', fingerprint: ''
  }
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
  const project = {
    path: '/one', name: 'One', state: 'secondary' as const, running: true,
    loaded: true, threadCount: 0, threads: [], pinned: false
  }
  useWorkspaceProjectsStore.setState({ projects: [
    { ...project, kind: 'remote', projectId: 'remote:ssh:one', connectionKey: 'remote' },
    { ...project, kind: 'local', projectId: '/one', connectionKey: 'one' },
    { ...project, kind: 'local', path: '/two', projectId: '/two', connectionKey: 'two' }
  ] })

  render(<LocaleProvider loadSettings={false}><SpaceUsageSection record={record} onOpenChat={vi.fn()} /></LocaleProvider>)

  expect(await screen.findByText('+20')).toBeTruthy()
  expect(screen.getByText('-8')).toBeTruthy()
  expect(within(screen.getByRole('row', { name: /First/ })).getByRole('cell', { name: '1' })).toBeTruthy()
  expect(within(screen.getByRole('row', { name: /Second/ })).getByRole('cell', { name: '2' })).toBeTruthy()
  expect(getThreadPulls).not.toHaveBeenCalledWith('same', 'remote')
})
