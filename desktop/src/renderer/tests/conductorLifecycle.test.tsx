import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { ConductorPausedComposer } from '../components/conductor/ConductorControls'
import { runConductorCheckIn } from '../components/conductor/conductorProactive'
import { confirmAndDeleteConductor } from '../components/conductor/conductorThread'
import { useUnpinContextMenu } from '../components/sidebar/sidebarDestinations'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/conductor/conductorProactive', () => ({ runConductorCheckIn: vi.fn() }))

const CONDUCTOR_RECORD: OwnedThreadRecord = {
  pluginId: 'conductor',
  key: 'conductor',
  space: 'conductor',
  title: 'Conductor',
  threadId: 'thread-conductor-1',
  workspacePath: '/chats',
  fingerprint: '{}',
  paused: true
}

describe('Conductor lifecycle', () => {
  beforeEach(() => {
    useOwnedThreadsStore.getState().setRecords([CONDUCTOR_RECORD])
    useThreadStore.setState({ activeThreadId: CONDUCTOR_RECORD.threadId, activeThread: null })
  })

  afterEach(() => {
    cleanup()
    useOwnedThreadsStore.getState().setRecords([])
    useThreadStore.setState({ activeThreadId: null, activeThread: null, threadList: [] })
  })

  it('allows pausing All projects only after its own first turn, regardless of the active space', async () => {
    const setOwnedPaused = vi.fn(async () => CONDUCTOR_RECORD)
    installDesktopApiMock({ threadTasks: { setOwnedPaused } })
    useOwnedThreadsStore.getState().setRecords([{ ...CONDUCTOR_RECORD, paused: false }])
    const allProjects: ThreadSummary = {
      id: CONDUCTOR_RECORD.threadId,
      displayName: null,
      status: 'active',
      originChannel: 'dotcraft-desktop',
      createdAt: '',
      lastActiveAt: '',
      turnCount: 0
    }
    const space = { ...allProjects, id: 'other-space', turnCount: 1 }
    useThreadStore.setState({ activeThreadId: space.id, threadList: [space, allProjects] })

    function Destination() {
      const { open, menu } = useUnpinContextMenu()
      return <>
        <button onContextMenu={(event) => open(event, { id: 'conductor', conductor: true })}>Conductor</button>
        {menu}
      </>
    }

    render(<LocaleProvider loadSettings={false}><Destination /></LocaleProvider>)
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Conductor' }))
    expect(screen.queryByRole('menuitem', { name: 'Pause' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()

    act(() => useThreadStore.setState({ threadList: [space, { ...allProjects, turnCount: 1 }] }))
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }))
    })
    expect(setOwnedPaused).toHaveBeenCalledWith(allProjects.id, true)
  })

  it('resumes from the paused composer and deletes after confirmation', async () => {
    const setOwnedPaused = vi.fn(async () => ({ ...CONDUCTOR_RECORD, paused: undefined }))
    const deleteOwned = vi.fn(async () => true)
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never },
      threadTasks: { setOwnedPaused, deleteOwned }
    })

    render(
      <LocaleProvider>
        <ConductorPausedComposer threadId={CONDUCTOR_RECORD.threadId}>
          <div data-testid="underlying-composer">Composer</div>
        </ConductorPausedComposer>
        <ConfirmDialogHost />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByTestId('conductor-paused-bar-resume'))
    expect(setOwnedPaused).toHaveBeenCalledWith(CONDUCTOR_RECORD.threadId, false)
    await vi.waitFor(() => expect(runConductorCheckIn).toHaveBeenCalledWith('resume', CONDUCTOR_RECORD.threadId))
    expect(screen.queryByTestId('conductor-paused-bar')).toBeNull()

    const deletePromise = confirmAndDeleteConductor(CONDUCTOR_RECORD)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await expect(deletePromise).resolves.toBe(true)
    expect(deleteOwned).toHaveBeenCalledWith(CONDUCTOR_RECORD.threadId)
    expect(useOwnedThreadsStore.getState().records).toEqual([])
  })
})
