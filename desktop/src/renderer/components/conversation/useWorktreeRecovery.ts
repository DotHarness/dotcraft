import { useCallback, useEffect, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConnectionStore } from '../../stores/connectionStore'
import { useGitStore } from '../../stores/gitStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import type { Thread } from '../../types/thread'

export type WorktreeRecoveryKind = 'available' | 'restorable' | 'gone' | 'unavailable'

export interface WorktreeStatusSnapshot {
  exists: boolean
  isGitWorktree: boolean
  branchExists?: boolean
  branchName?: string
  path?: string
}

export interface UseWorktreeRecoveryResult {
  kind: WorktreeRecoveryKind
  status: WorktreeStatusSnapshot | null
  busy: boolean
  blocked: boolean
  restore: () => Promise<void>
  detach: () => Promise<void>
  retry: () => Promise<void>
}

function classifyStatus(status: WorktreeStatusSnapshot | null): WorktreeRecoveryKind {
  if (!status || status.isGitWorktree) return 'available'
  return status.branchExists ? 'restorable' : 'gone'
}

export function useWorktreeRecovery(
  thread: Thread | null,
  enabled: boolean
): UseWorktreeRecoveryResult {
  const t = useT()
  const connected = useConnectionStore((s) => s.status === 'connected')
  const gitWorktrees = useConnectionStore((s) => s.capabilities?.gitWorktrees === true)
  const [kind, setKind] = useState<WorktreeRecoveryKind>('available')
  const [status, setStatus] = useState<WorktreeStatusSnapshot | null>(null)
  const [busy, setBusy] = useState(false)

  const threadId = thread?.id ?? null
  const worktreePath = thread?.worktree?.path ?? null
  const active = Boolean(enabled && connected && gitWorktrees && threadId && worktreePath)

  const inspect = useCallback(async (cancelled?: () => boolean): Promise<void> => {
    if (!active || !threadId) {
      setKind('available')
      setStatus(null)
      return
    }

    try {
      const response = await window.api.appServer.sendRequest(
        'worktree/status',
        { threadId },
        15_000
      ) as { status?: WorktreeStatusSnapshot }
      if (cancelled?.()) return
      const next = response?.status ?? null
      setStatus(next)
      setKind(classifyStatus(next))
    } catch {
      if (cancelled?.()) return
      setStatus(null)
      setKind('unavailable')
    }
  }, [active, threadId])

  useEffect(() => {
    if (!active) {
      setKind('available')
      setStatus(null)
      return
    }

    let disposed = false
    const isCancelled = () => disposed
    void inspect(isCancelled)

    const onFocus = (): void => {
      void inspect(isCancelled)
    }
    window.addEventListener('focus', onFocus)
    return () => {
      disposed = true
      window.removeEventListener('focus', onFocus)
    }
  }, [active, inspect, worktreePath])

  const restore = useCallback(async (): Promise<void> => {
    if (!threadId || busy) return
    setBusy(true)
    try {
      const response = await window.api.appServer.sendRequest(
        'worktree/restore',
        { threadId },
        120_000
      ) as { status?: WorktreeStatusSnapshot }
      const next = response?.status ?? null
      setStatus(next)
      setKind(classifyStatus(next))
      if (worktreePath) {
        await useGitStore.getState().ensureBranches(worktreePath, { force: true })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      addToast(t('worktreeRecovery.restoreFailed', { error: message }), 'error')
      await inspect()
    } finally {
      setBusy(false)
    }
  }, [busy, inspect, t, threadId, worktreePath])

  const detach = useCallback(async (): Promise<void> => {
    if (!threadId || busy) return
    setBusy(true)
    try {
      const response = await window.api.appServer.sendRequest(
        'thread/worktree/handoff',
        { threadId, mode: 'local' },
        60_000
      ) as { thread?: Thread }
      const nextThread = response?.thread
      if (nextThread) {
        const normalized: Thread = {
          ...nextThread,
          effectiveWorkspacePath: nextThread.effectiveWorkspacePath || nextThread.workspacePath,
          worktree: null
        }
        const store = useThreadStore.getState()
        store.upsertThreads([normalized])
        if (store.activeThreadId === normalized.id || store.activeThread?.id === normalized.id) {
          store.setActiveThread(normalized)
        }
        const localRoot = normalized.workspacePath || normalized.effectiveWorkspacePath
        if (localRoot) {
          await useGitStore.getState().ensureBranches(localRoot, { force: true })
        }
      }
      setStatus(null)
      setKind('available')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      addToast(t('workspaceFooter.handoffFailed', { error: message }), 'error')
      await inspect()
    } finally {
      setBusy(false)
    }
  }, [busy, inspect, t, threadId])

  const retry = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      await inspect()
    } finally {
      setBusy(false)
    }
  }, [busy, inspect])

  return {
    kind,
    status,
    busy,
    blocked: kind !== 'available',
    restore,
    detach,
    retry
  }
}
