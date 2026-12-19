import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { ConductorPausedComposer } from '../components/conductor/ConductorControls'
import { runConductorCheckIn } from '../components/conductor/conductorProactive'
import { confirmAndDeleteConductor } from '../components/conductor/conductorThread'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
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
    useThreadStore.setState({ activeThreadId: null, activeThread: null })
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
