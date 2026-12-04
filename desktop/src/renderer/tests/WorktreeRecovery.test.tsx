import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { JSX } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorktreeRecovery } from '../components/conversation/useWorktreeRecovery'
import { WorktreeHandoffDialog } from '../components/conversation/WorktreeHandoffDialog'
import { WorktreeRecoveryRail } from '../components/conversation/WorktreeRecoveryRail'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { useThreadStore } from '../stores/threadStore'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

const WORKSPACE = 'X:/workspace'
const WORKTREE_PATH = 'X:/workspace/.craft/worktrees/feature-a'

function makeWorktreeThread(): Thread {
  return {
    id: 'thread-wt',
    workspacePath: WORKSPACE,
    effectiveWorkspacePath: WORKTREE_PATH,
    displayName: 'Feature work',
    status: 'active',
    turns: [],
    worktree: {
      id: 'wt-1',
      sourceThreadId: 'thread-wt',
      workspacePath: WORKSPACE,
      sourceWorkspacePath: WORKSPACE,
      path: WORKTREE_PATH,
      branchName: 'dotcraft/feature-a',
      baseRef: 'HEAD',
      baseHead: 'abc123',
      head: 'abc123',
      createdAt: '2026-12-01T00:00:00Z'
    }
  } as unknown as Thread
}

function RecoveryHarness({ thread }: { thread: Thread }): JSX.Element {
  const recovery = useWorktreeRecovery(thread, true)
  return (
    <div>
      <span data-testid="recovery-kind">{recovery.kind}</span>
      {recovery.kind !== 'available' && (
        <WorktreeRecoveryRail
          kind={recovery.kind}
          busy={recovery.busy}
          onRestore={() => { void recovery.restore() }}
          onDetach={() => { void recovery.detach() }}
          onRetry={() => { void recovery.retry() }}
        />
      )}
    </div>
  )
}

describe('Worktree recovery UI', () => {
  beforeEach(() => {
    useConnectionStore.setState({ status: 'connected', capabilities: { gitWorktrees: true } })
    useThreadStore.setState({ activeThread: null, threadList: [] })
  })

  it('shows restorable rail and dismisses cleanly after restore', async () => {
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'worktree/status') {
        return { status: { exists: false, isGitWorktree: false, branchExists: true, branchName: 'dotcraft/feature-a' } }
      }
      if (method === 'worktree/restore') {
        return { status: { exists: true, isGitWorktree: true, branchExists: true, branchName: 'dotcraft/feature-a' } }
      }
      return {}
    })
    installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest } })

    render(
      <LocaleProvider loadSettings={false}>
        <RecoveryHarness thread={makeWorktreeThread()} />
      </LocaleProvider>
    )

    expect(await screen.findByText('Worktree cleaned up')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Detach to local' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Restore worktree' }))

    await waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith('worktree/restore', { threadId: 'thread-wt' }, 120_000)
      expect(screen.queryByTestId('worktree-recovery-rail')).toBeNull()
    })
  })

  it('shows missing rail when branch is gone and detaches thread to local', async () => {
    const thread = makeWorktreeThread()
    useThreadStore.setState({ activeThread: thread, threadList: [thread] })
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'worktree/status') {
        return { status: { exists: true, isGitWorktree: false, branchExists: false, branchName: 'dotcraft/feature-a' } }
      }
      if (method === 'thread/worktree/handoff') {
        return { thread: { ...thread, worktree: null, effectiveWorkspacePath: WORKSPACE } }
      }
      return {}
    })
    installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest } })

    render(
      <LocaleProvider loadSettings={false}>
        <RecoveryHarness thread={thread} />
      </LocaleProvider>
    )

    expect(await screen.findByText('Current working directory missing')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Detach to local' }))

    await waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith('thread/worktree/handoff', { threadId: 'thread-wt', mode: 'local' }, 60_000)
      expect(useThreadStore.getState().activeThread?.worktree).toBeNull()
      expect(screen.queryByTestId('worktree-recovery-rail')).toBeNull()
    })
  })

  it('switches WorktreeHandoffDialog to detach-only copy when worktree is missing and uses live branch when present', async () => {
    const thread = makeWorktreeThread()
    const missingReq = vi.fn(async (method: string) => {
      if (method === 'worktree/status') {
        return { status: { exists: true, isGitWorktree: false, branchExists: false, branchName: 'dotcraft/feature-a' } }
      }
      return {}
    })
    installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest: missingReq } })

    const { unmount } = render(
      <LocaleProvider loadSettings={false}>
        <WorktreeHandoffDialog
          mode="local"
          thread={thread}
          localWorkspacePath={WORKSPACE}
          onClose={() => {}}
          onComplete={() => {}}
        />
      </LocaleProvider>
    )

    expect(await screen.findByText('Detach chat to local')).toBeTruthy()
    expect(screen.getByText('Stays unchanged')).toBeTruthy()
    unmount()

    const liveReq = vi.fn(async (method: string) => {
      if (method === 'worktree/status') {
        return { status: { exists: true, isGitWorktree: true, branchExists: true, branchName: 'feat/renamed-live' } }
      }
      return {}
    })
    installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest: liveReq } })

    render(
      <LocaleProvider loadSettings={false}>
        <WorktreeHandoffDialog
          mode="local"
          thread={thread}
          localWorkspacePath={WORKSPACE}
          onClose={() => {}}
          onComplete={() => {}}
        />
      </LocaleProvider>
    )

    expect(await screen.findByText('feat/renamed-live')).toBeTruthy()
  })
})
