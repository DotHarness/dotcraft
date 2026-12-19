import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { forgePullKey, type ForgeRefTarget } from '../../shared/forgeReferences'
import type { AutoFixView, AutoFixViews } from '../../shared/pullRequestAutoFix'
import { useT } from '../contexts/LocaleContext'
import { addToast } from './toastStore'

export const useAutoFixStore = create<{ watchedViews: AutoFixViews }>(() => ({ watchedViews: {} }))

let initialized = false

function ensurePullWatchesSync(): void {
  if (initialized) return
  const api = window.api?.pullWatches
  if (!api) return
  initialized = true
  const initial = useAutoFixStore.getState().watchedViews
  api.onChanged(watchedViews => useAutoFixStore.setState({ watchedViews }))
  void api.getViews().then(watchedViews => {
    if (useAutoFixStore.getState().watchedViews === initial) useAutoFixStore.setState({ watchedViews })
  }, () => undefined)
}

export function useThreadWatches(threadId: string | null | undefined) {
  useEffect(ensurePullWatchesSync, [])
  return useAutoFixStore(state => threadId ? state.watchedViews[threadId] : undefined)
}

export function useAutoFixWaiting(threadId: string): boolean {
  const watches = useThreadWatches(threadId)
  return watches?.some(({ progress }) => progress.state === 'waiting' || progress.state === 'paused') ?? false
}

const inspections = new Map<string, Promise<AutoFixView | null>>()

export function usePullAutoFix(threadId: string, pull: ForgeRefTarget | null, workspacePath?: string): {
  view: AutoFixView | null
  toggle: () => void
} {
  const t = useT()
  const watches = useThreadWatches(threadId)
  const key = pull && forgePullKey(pull)
  const own = watches?.find(watch => forgePullKey(watch.pull) === key)
  const owner = useAutoFixStore(state => key && Object.keys(state.watchedViews).find(id =>
    state.watchedViews[id].some(watch => forgePullKey(watch.pull) === key)))
  const [inspection, setInspection] = useState<{ id: string; view: AutoFixView | null }>()
  const id = `${threadId}:${key}:${owner ?? ''}`
  const { provider, host, path, number } = pull ?? {}

  useEffect(() => {
    if (owner === threadId || !provider || !host || !path || !number) return
    let active = true
    let request = inspections.get(id)
    if (!request) {
      request = window.api.pullWatches.inspect({ threadId, pull: { provider, host, path, number, kind: 'pull' } })
        .catch(() => null).finally(() => inspections.delete(id))
      inspections.set(id, request)
    }
    void request.then(view => {
      if (active) setInspection({ id, view })
    })
    return () => { active = false }
  }, [id, threadId, owner, provider, host, path, number])

  const view: AutoFixView | null = own ? { kind: 'on', progress: own.progress }
    : inspection?.id === id && inspection.view?.kind !== 'on' ? inspection.view : null
  const toggle = (): void => {
    if (!pull) return
    const { provider, host, path, number } = pull
    void window.api.pullWatches.setEnabled({
      threadId, enabled: !own, workspacePath, pull: { provider, host, path, number, kind: 'pull' }
    }).catch((error: unknown) => {
      addToast(t('autoFix.failed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
  }
  return { view, toggle }
}
