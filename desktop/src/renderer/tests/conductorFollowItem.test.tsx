import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { ReadonlyThreadRow } from '../components/sidebar/ReadonlyThreadRow'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

const CONDUCTOR: OwnedThreadRecord = {
  pluginId: 'conductor',
  key: 'conductor',
  space: 'conductor',
  title: 'Conductor',
  threadId: 'thread-conductor',
  workspacePath: '/chats',
  fingerprint: '{}'
}
const PROJECT = {
  projectId: '/fixtures/workspace-b',
  kind: 'local',
  path: '/fixtures/workspace-b',
  name: 'workspace-b',
  state: 'secondary',
  running: true,
  loaded: true,
  threadCount: 1,
  threads: [],
  pinnedThreadIds: [],
  pinned: false
} as WorkspaceProjectSummary
const THREAD = {
  id: 'thread-b',
  displayName: 'Fix the build',
  status: 'active',
  originChannel: 'dotcraft-desktop',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastActiveAt: '2026-01-01T00:00:00.000Z'
} as ThreadSummary

describe('Follow with Conductor', () => {
  const sendOwned = vi.fn(async () => undefined)
  const linkedChats = vi.fn(async (): Promise<LinkedChatSummary[]> => [])

  beforeEach(() => {
    sendOwned.mockClear()
    linkedChats.mockResolvedValue([])
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never },
      threadTasks: { sendOwned, linkedChats }
    })
    useThreadStore.getState().reset()
    useLinkedChatsStore.setState({ byParent: {} })
  })

  afterEach(() => {
    cleanup()
    useOwnedThreadsStore.getState().setRecords([])
  })

  function openMenu(conductor: OwnedThreadRecord): void {
    useOwnedThreadsStore.getState().setRecords([conductor])
    render(<LocaleProvider><ReadonlyThreadRow thread={THREAD} project={PROJECT} /></LocaleProvider>)
    fireEvent.contextMenu(screen.getByRole('generic', { name: 'Fix the build' }))
  }

  it('sends the conductor a message that mentions the chat and its project', async () => {
    openMenu({ ...CONDUCTOR, scope: { name: 'Conductor', projectIds: [], instructions: 'Review changes.' } })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Follow with Conductor' }))

    await waitFor(() => expect(sendOwned).toHaveBeenCalledTimes(1))
    expect(sendOwned).toHaveBeenCalledWith({
      threadId: CONDUCTOR.threadId,
      input: [
        expect.objectContaining({
          type: 'contextRef',
          context: expect.objectContaining({ text: expect.stringContaining('[{"threadId":"thread-b","project":"/fixtures/workspace-b"}]') })
        }),
        { type: 'text', text: 'Follow ' },
        { type: 'text', text: '[@Fix the build](thread://thread-b?project=%2Ffixtures%2Fworkspace-b)' }
      ]
    })
  })

  it.each([
    { name: 'the conductor is paused', conductor: { ...CONDUCTOR, paused: true }, followed: false },
    { name: 'the conductor already follows the chat', conductor: CONDUCTOR, followed: true }
  ])('is not offered when $name', async ({ conductor, followed }) => {
    if (followed) linkedChats.mockResolvedValue([{ threadId: THREAD.id, projectId: PROJECT.projectId } as LinkedChatSummary])
    openMenu(conductor)
    await screen.findByRole('menuitem', { name: 'Copy chat ID' })
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Follow with Conductor' })).toBeNull())
  })
})
