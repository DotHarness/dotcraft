import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { forgePullKey, forgeRefNumberLabel, type ForgePullSummary } from '../../shared/forgeReferences'
import type { RemovedThreadPulls } from '../../shared/threadPulls'
import { useT } from '../contexts/LocaleContext'
import { addToast, useToastStore } from './toastStore'

const useRemovedPullsStore = create<{ byThread: RemovedThreadPulls }>(() => ({ byThread: {} }))

let initialized = false

function ensureRemovedPullsSync(): void {
  if (initialized) return
  const api = window.api?.forge
  if (!api) return
  initialized = true
  const initial = useRemovedPullsStore.getState().byThread
  api.onRemovedThreadPullsChanged(byThread => useRemovedPullsStore.setState({ byThread }))
  void api.getRemovedThreadPulls().then(byThread => {
    if (useRemovedPullsStore.getState().byThread === initial) useRemovedPullsStore.setState({ byThread })
  }, () => undefined)
}

export function useKeptPulls(
  threadId: string | null | undefined, pulls: readonly ForgePullSummary[]
): readonly ForgePullSummary[] {
  useEffect(ensureRemovedPullsSync, [])
  const removed = useRemovedPullsStore(state => threadId ? state.byThread[threadId] : undefined)
  return useMemo(() => removed ? pulls.filter(pull => !removed.includes(forgePullKey(pull))) : pulls, [removed, pulls])
}

export function useKeptPull(threadId: string, pull: ForgePullSummary | null): ForgePullSummary | null {
  useEffect(ensureRemovedPullsSync, [])
  const removed = useRemovedPullsStore(state => pull != null && state.byThread[threadId]?.includes(forgePullKey(pull)))
  return removed ? null : pull
}

export function useRemovePull(threadId: string, pull: ForgePullSummary, autoFixOn: boolean): () => void {
  const t = useT()
  const { provider, host, path, number } = pull
  const setRemoved = (removed: boolean): Promise<void> =>
    window.api.forge.setThreadPullRemoved({ threadId, removed, pull: { provider, host, path, number, kind: 'pull' } })
  const fail = (error: unknown): void => {
    addToast(t('summary.pullRequests.removeFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
  }
  return () => {
    void setRemoved(true).then(() => {
      useToastStore.getState().showToast({
        message: t(autoFixOn ? 'summary.pullRequests.removedAutoFix' : 'summary.pullRequests.removed', {
          reference: forgeRefNumberLabel(pull)
        }),
        type: 'info',
        duration: 8000,
        action: { label: t('common.undo'), onClick: () => { void setRemoved(false).catch(fail) } }
      })
    }).catch(fail)
  }
}
