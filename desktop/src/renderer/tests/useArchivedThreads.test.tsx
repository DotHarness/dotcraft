import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RawNotificationPayload } from '../../shared/appServerBoundary'
import type { ArchivedThreadSource } from '../components/settings/archivedThreads/archivedThreadsModel'
import { useArchivedThreads } from '../components/settings/archivedThreads/useArchivedThreads'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

const sources: ArchivedThreadSource[] = [
  { key: 'alpha', name: 'Alpha', kind: 'local', path: 'fixture/shared', identityWorkspacePath: 'fixture/shared',
    state: 'foreground', live: true, foreground: true },
  { key: 'remote:beta', name: 'Beta', kind: 'remote', path: 'fixture/beta', identityWorkspacePath: 'fixture/shared',
    state: 'secondary', live: true, foreground: false }
]

function archivedThread(id: string): ThreadSummary {
  return {
    id, displayName: id, status: 'archived', originChannel: 'dotcraft-desktop',
    createdAt: '2026-11-01T00:00:00Z', lastActiveAt: '2026-11-01T00:00:00Z'
  }
}

async function setup() {
  const listeners = new Set<(payload: RawNotificationPayload) => void>()
  const threadLists = new Map([
    ['alpha', [archivedThread('shared')]],
    ['remote:beta', [archivedThread('shared')]]
  ])
  const sendConnectionRequest = vi.fn(async (key: string, _method: string, _params: unknown) => ({
    data: threadLists.get(key) ?? []
  }))
  installDesktopApiMock({
    appServer: {
      sendConnectionRequest,
      onNotificationRaw: callback => {
        listeners.add(callback)
        return () => { listeners.delete(callback) }
      }
    }
  })
  const { result } = renderHook(() => useArchivedThreads(sources))
  await waitFor(() => {
    expect(result.current.states.get('alpha')?.status).toBe('ready')
    expect(result.current.states.get('remote:beta')?.status).toBe('ready')
  })
  sendConnectionRequest.mockClear()

  return {
    threadLists,
    sendConnectionRequest,
    notify: (payload: RawNotificationPayload) => listeners.forEach(listener => listener(payload)),
    ids: (key: string) => result.current.states.get(key)?.threads.map(thread => thread.id)
  }
}

describe('archived chats notifications', () => {
  it('refreshes only the project that archived a thread, even when workspace paths match', async () => {
    const { threadLists, sendConnectionRequest, notify, ids } = await setup()
    threadLists.set('remote:beta', [archivedThread('shared'), archivedThread('newly-archived')])

    await act(async () => notify({
      method: 'thread/archived', connectionKey: 'remote:beta', workspacePath: 'fixture/shared',
      params: { threadId: 'newly-archived' }
    }))

    expect(sendConnectionRequest.mock.calls).toEqual([
      ['remote:beta', 'thread/list', expect.objectContaining({ scope: 'workspace', includeArchived: true })]
    ])
    expect(ids('alpha')).toEqual(['shared'])
    expect(ids('remote:beta')).toEqual(['shared', 'newly-archived'])
  })

  it.each(['thread/unarchived', 'thread/deleted'])('scopes %s to the originating project', async method => {
    const { sendConnectionRequest, notify, ids } = await setup()

    act(() => notify({ method, connectionKey: 'remote:beta', params: { threadId: 'shared' } }))

    expect(ids('remote:beta')).toEqual([])
    expect(ids('alpha')).toEqual(['shared'])
    expect(sendConnectionRequest).not.toHaveBeenCalled()
  })
})
