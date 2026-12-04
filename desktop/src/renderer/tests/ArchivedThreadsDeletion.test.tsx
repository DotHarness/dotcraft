import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ArchivedThreadsSettingsView } from '../components/settings/archivedThreads/ArchivedThreadsSettingsView'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useToastStore } from '../stores/toastStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  useWorkspaceProjectsStore.getState().reset()
})

afterEach(() => vi.restoreAllMocks())

function archived(id: string, displayName: string): ThreadSummary {
  return {
    id, displayName, status: 'archived', originChannel: 'dotcraft-desktop',
    createdAt: '2026-11-01T00:00:00Z', lastActiveAt: '2026-11-01T00:00:00Z'
  }
}

function renderArchived(
  lists: Map<string, ThreadSummary[]>,
  deleteThread: (key: string, params: unknown) => Promise<unknown>
) {
  const sendConnectionRequest = vi.fn(async (key: string, method: string, params: unknown, _timeout?: number | null) => {
    if (method === 'thread/list') return { data: lists.get(key) ?? [] }
    if (method === 'thread/delete') return deleteThread(key, params)
    throw new Error(`Unexpected RPC: ${method}`)
  })
  installDesktopApiMock({ appServer: { sendConnectionRequest, onNotificationRaw: () => () => undefined } })
  const workspace = (key: string, foreground: boolean) => ({
    projectId: key, path: `/test/${key}`, kind: 'local' as const, name: key,
    state: foreground ? 'foreground' as const : 'secondary' as const, running: true, loaded: true,
    threadListLoaded: true, threadCount: 0, threads: [], pinned: false, pinnedThreadIds: []
  })
  useWorkspaceProjectsStore.getState().setPayload({
    foregroundWorkspacePath: '/test/first',
    foregroundProjectId: 'first',
    secondaryLimit: 8,
    projects: [workspace('first', true), workspace('other', false)]
  })
  render(
    <LocaleProvider loadSettings={false}>
      <ConfirmDialogHost />
      <ArchivedThreadsSettingsView />
    </LocaleProvider>
  )
  return sendConnectionRequest
}

async function confirmDeleteAll(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Delete all', exact: true }))
  const submit = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete all', exact: true })
  await act(async () => { fireEvent.click(submit) })
}

it('waits for the owning server before removing archived chats or reporting a result', async () => {
  const lists = new Map([['first', [archived('archived-1', 'Archived fixture')]]])
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const send = renderArchived(lists, async () => {
    await pending
    lists.set('first', [])
    return {}
  })
  await screen.findByText('Archived fixture')
  await confirmDeleteAll()

  await waitFor(() => expect(send).toHaveBeenCalledWith('first', 'thread/delete', { threadId: 'archived-1' }, null))
  expect(screen.getByText('Archived fixture')).toBeTruthy()
  expect(useToastStore.getState().toasts).toEqual([])

  await act(async () => finish())
  await waitFor(() => expect(screen.queryByText('Archived fixture')).toBeNull())
  expect(useToastStore.getState().toasts.map(toast => toast.type)).toEqual(['success'])
})

it('refreshes the affected archive source when a delete fails after removing another chat', async () => {
  const deleted = archived('archived-1', 'First fixture')
  const failed = archived('archived-2', 'Second fixture')
  const lists = new Map([['first', [deleted, failed]], ['other', []]])
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const send = renderArchived(lists, async (_key, params) => {
    if ((params as { threadId: string }).threadId === deleted.id) {
      lists.set('first', [{ ...failed, displayName: 'Remaining on server' }])
      return {}
    }
    throw new Error('Fixture deletion failed')
  })
  await screen.findByText('First fixture')
  await waitFor(() => expect(send.mock.calls.filter(([, method]) => method === 'thread/list')).toHaveLength(2))
  send.mockClear()
  await confirmDeleteAll()

  expect(await screen.findByText('Remaining on server')).toBeTruthy()
  expect(screen.queryByText('First fixture')).toBeNull()
  expect(send.mock.calls.filter(([, method]) => method === 'thread/list').map(([key]) => key)).toEqual(['first'])
  expect(useToastStore.getState().toasts.map(toast => toast.type)).toEqual(['warning'])
})
