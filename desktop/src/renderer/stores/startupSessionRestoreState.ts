import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'

interface StartupRestoredThreadGuard {
  threadId: string
  workspaceKey: string
}

let activeGuard: StartupRestoredThreadGuard | null = null
const fallbackListeners = new Set<() => void>()

export function markStartupRestoredThread(threadId: string, workspaceKey: string): void {
  const id = threadId.trim()
  const key = normalizeWorkspaceProjectKey(workspaceKey)
  activeGuard = id && key ? { threadId: id, workspaceKey: key } : null
}

export function isStartupRestoredThread(threadId: string, workspaceKey?: string): boolean {
  if (!activeGuard || activeGuard.threadId !== threadId) return false
  if (workspaceKey === undefined) return true
  return activeGuard.workspaceKey === normalizeWorkspaceProjectKey(workspaceKey)
}

export function clearStartupRestoredThread(threadId?: string): void {
  if (!activeGuard) return
  if (threadId === undefined || activeGuard.threadId === threadId) {
    activeGuard = null
  }
}

export function notifyStartupRestoreTargetCleared(): void {
  for (const listener of fallbackListeners) listener()
}

export function onStartupRestoreTargetCleared(listener: () => void): () => void {
  fallbackListeners.add(listener)
  return () => {
    fallbackListeners.delete(listener)
  }
}
