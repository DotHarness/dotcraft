import { useEffect } from 'react'
import { create } from 'zustand'
import type { ForgeRefTarget } from '../../shared/forgeReferences'
import type { AutoFixView } from '../../shared/pullRequestAutoFix'

interface InspectedEntry {
  pullKey: string
  pull: ForgeRefTarget
  workspacePath?: string
  view: AutoFixView | null
}

interface AutoFixStore {
  views: Record<string, AutoFixView>
  watchedViews: Record<string, AutoFixView>
  inspected: Record<string, InspectedEntry>
  setEnabled: ((threadId: string, enabled: boolean) => Promise<void>) | null
}

function pullTargetKey(pull: ForgeRefTarget): string {
  return `${pull.provider}|${pull.host.toLowerCase()}|${pull.path.toLowerCase()}|${pull.number}`
}

function mergeViews(
  watched: Record<string, AutoFixView>,
  inspected: Record<string, InspectedEntry>
): Record<string, AutoFixView> {
  const merged: Record<string, AutoFixView> = { ...watched }
  for (const [threadId, entry] of Object.entries(inspected)) {
    if (!merged[threadId] && entry.view) merged[threadId] = entry.view
  }
  return merged
}

let initialized = false

function ensurePullWatchesSync(): void {
  if (initialized) return
  const api = typeof window !== 'undefined' ? window.api?.pullWatches : undefined
  if (!api) return
  initialized = true

  const applyWatched = (watched: Record<string, AutoFixView>): void => {
    const state = useAutoFixStore.getState()
    useAutoFixStore.setState({
      watchedViews: watched,
      views: mergeViews(watched, state.inspected)
    })
    for (const [threadId, entry] of Object.entries(state.inspected)) {
      if (!watched[threadId]) {
        void refreshInspected(threadId, entry.pull, entry.workspacePath)
      }
    }
  }

  useAutoFixStore.setState({
    setEnabled: async (threadId: string, enabled: boolean): Promise<void> => {
      const entry = useAutoFixStore.getState().inspected[threadId]
      await api.setEnabled({
        threadId,
        enabled,
        ...(entry ? { pull: entry.pull, workspacePath: entry.workspacePath } : {})
      })
    }
  })

  api.onChanged(applyWatched)
  void api.getViews().then(applyWatched, () => undefined)
}

async function refreshInspected(threadId: string, pull: ForgeRefTarget, workspacePath?: string): Promise<void> {
  const api = typeof window !== 'undefined' ? window.api?.pullWatches : undefined
  if (!api) return
  const pullKey = pullTargetKey(pull)
  try {
    const view = await api.inspect({ threadId, pull })
    const state = useAutoFixStore.getState()
    const current = state.inspected[threadId]
    if (current && current.pullKey !== pullKey) return
    const nextInspected: Record<string, InspectedEntry> = {
      ...state.inspected,
      [threadId]: { pullKey, pull, workspacePath, view }
    }
    useAutoFixStore.setState({
      inspected: nextInspected,
      views: mergeViews(state.watchedViews, nextInspected)
    })
  } catch {
  }
}

export function inspectThreadPullAutoFix(threadId: string, pull: ForgeRefTarget, workspacePath?: string): void {
  ensurePullWatchesSync()
  const pullKey = pullTargetKey(pull)
  const state = useAutoFixStore.getState()
  const nextInspected: Record<string, InspectedEntry> = {
    ...state.inspected,
    [threadId]: {
      pullKey,
      pull,
      workspacePath,
      view: state.inspected[threadId]?.pullKey === pullKey ? state.inspected[threadId].view : null
    }
  }
  useAutoFixStore.setState({
    inspected: nextInspected,
    views: mergeViews(state.watchedViews, nextInspected)
  })
  void refreshInspected(threadId, pull, workspacePath)
}

export function useAutoFixWaiting(threadId: string): boolean {
  useEffect(() => {
    ensurePullWatchesSync()
  }, [])
  return useAutoFixStore((state) => {
    const view = state.views[threadId]
    return view?.kind === 'on' && (view.progress.state === 'waiting' || view.progress.state === 'paused')
  })
}

export const useAutoFixStore = create<AutoFixStore>(() => ({
  views: {},
  watchedViews: {},
  inspected: {},
  setEnabled: null
}))
