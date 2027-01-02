import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { forgePullKey, type ForgePullSummary } from '../../shared/forgeReferences'
import { useConnectionStore } from './connectionStore'
import { normalizeGitPathKey, useGitStore } from './gitStore'
import { useLinkedChatPull, type PullChat } from './linkedChatPull'
import { useThreadWatches } from './pullRequestAutoFixStore'
import { useKeptPull, useKeptPulls } from './removedPulls'
import { getThreadConnection } from './threadConnectionStore'
import { useThreadStore } from './threadStore'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'

const EMPTY: readonly ForgePullSummary[] = []
const usePulls = create<Record<string, readonly ForgePullSummary[]>>(() => ({}))
const observers = new Map<string, { count: number; revision: string; refresh: () => Promise<void>; dispose: () => void }>()

function pullCacheKey(threadId: string, connectionKey: string): string {
  return JSON.stringify([threadId, connectionKey])
}

function observe(threadId: string, connectionKey: string, revision: string): () => void {
  const key = pullCacheKey(threadId, connectionKey)
  const current = observers.get(key)
  if (current) {
    current.count++
    if (current.revision !== revision) {
      current.revision = revision
      void current.refresh()
    }
    return release
  }

  let pending = false
  let dirty = false
  let disposed = false
  const refresh = async (): Promise<void> => {
    if (pending) {
      dirty = true
      return
    }
    pending = true
    try {
      const pulls = await window.api.forge.getThreadPulls(threadId, connectionKey)
      if (!disposed && !dirty) usePulls.setState({ [key]: pulls })
    } catch {
    } finally {
      pending = false
      if (dirty && !disposed) {
        dirty = false
        void refresh()
      }
    }
  }
  const stop = window.api.appServer.onNotificationRaw(({ method, params, connectionKey: source }) => {
    if (source && source !== connectionKey) return
    if (!['turn/completed', 'turn/failed', 'turn/cancelled', 'thread/rolledBack'].includes(method)) return
    const payload = params as { threadId?: string; turn?: { threadId?: string } }
    if ((payload.threadId ?? payload.turn?.threadId) === threadId) void refresh()
  })
  const stopCheckouts = window.api.forge.onThreadPullCheckoutsChanged(changed => {
    if (changed === threadId) void refresh()
  })
  const timer = window.setInterval(() => {
    if (document.hasFocus() && usePulls.getState()[key]?.some(isOpenPull)) void refresh()
  }, 30_000)
  window.addEventListener('focus', refresh)
  observers.set(key, { count: 1, revision, refresh, dispose() {
    disposed = true
    stop()
    stopCheckouts()
    window.clearInterval(timer)
    window.removeEventListener('focus', refresh)
  } })
  void refresh()
  return release

  function release(): void {
    const observer = observers.get(key)!
    if (--observer.count !== 0) return
    observer.dispose()
    observers.delete(key)
  }
}

function isOpenPull(pull: ForgePullSummary): boolean {
  return pull.state !== 'merged' && pull.state !== 'closed'
}

export function usePendingThreadPulls(chats: readonly { threadId: string; connectionKey?: string }[]): boolean {
  return usePulls(state => chats.some(({ threadId, connectionKey }) =>
    connectionKey && state[pullCacheKey(threadId, connectionKey)] === undefined))
}

export function useCachedThreadPulls(
  threadId: string | null | undefined, connectionKey: string | null | undefined
): readonly ForgePullSummary[] {
  const key = threadId && connectionKey ? pullCacheKey(threadId, connectionKey) : null
  return useKeptPulls(threadId, usePulls(state => key ? state[key] ?? EMPTY : EMPTY))
}

export function useThreadPulls(threadId: string | null | undefined, projectId?: string): readonly ForgePullSummary[] {
  const foreground = useConnectionStore(state => state.connectionKey)
  const retained = threadId ? getThreadConnection(threadId)?.connectionKey : null
  const project = useWorkspaceProjectsStore(state => threadId ? state.projects.find(p =>
    projectId ? p.projectId === projectId : p.connectionKey === (retained ?? foreground)) : undefined)
  const cwd = useThreadStore(state => threadId && state.activeThread?.id === threadId
    ? state.activeThread.effectiveWorkspacePath || state.activeThread.workspacePath : null)
  const branch = useGitStore(state => cwd ? state.branchesByPath[normalizeGitPathKey(cwd)]?.snapshot?.current : null)
  const connection = projectId
    ? project?.loaded ? project.connectionKey : undefined
    : project?.connectionKey ?? retained ?? foreground
  const watches = useThreadWatches(threadId)
  const revision = JSON.stringify([project?.connectionId, project?.primaryFolder, project?.secondaryFolders,
    branch, watches?.map(watch => forgePullKey(watch.pull))])
  useEffect(() => {
    if (!threadId || !connection) return
    return observe(threadId, connection, revision)
  }, [threadId, connection, revision])
  return useCachedThreadPulls(threadId, connection ?? projectId)
}

export function useLinkedChatPulls(chat: PullChat): readonly ForgePullSummary[] {
  const live = useThreadPulls(chat.threadId, chat.projectId)
  const connected = useWorkspaceProjectsStore(state => state.projects.some(project =>
    project.projectId === chat.projectId && project.loaded))
  const pulls = useKeptPulls(chat.threadId, chat.pulls && (!connected || !live.length) ? chat.pulls : live)
  const recorded = useKeptPull(chat.threadId, useLinkedChatPull(chat))
  return useMemo(() => {
    if (!recorded || pulls.some(pull => forgePullKey(pull) === forgePullKey(recorded))) return pulls
    return [...pulls, recorded]
  }, [pulls, recorded])
}
