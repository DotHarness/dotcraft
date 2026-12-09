import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { useThreadStore } from '../stores/threadStore'
import { viewerRootsFor } from './viewerRoots'

export function threadViewerRoots(workspacePath: string, threadId: string): string[] {
  const { activeThread, threadList } = useThreadStore.getState()
  const thread = activeThread?.id === threadId
    ? activeThread
    : threadList.find((candidate) => candidate.id === threadId)
  const worktreeSourcePath = thread?.worktree
    ? (activeThread?.id === threadId ? activeThread.configuration?.cwd : undefined) ?? thread.worktree.sourceWorkspacePath
    : undefined
  return viewerRootsFor(
    thread?.effectiveWorkspacePath ?? workspacePath, thread?.workspacePath ?? workspacePath, worktreeSourcePath
  )
}

export function threadReviewRoots(threadId: string, roots: readonly string[]): string[] {
  const { activeThread, threadList } = useThreadStore.getState()
  const thread = activeThread?.id === threadId
    ? activeThread
    : threadList.find((candidate) => candidate.id === threadId)
  const primary = thread?.effectiveWorkspacePath?.trim() || roots[0]?.trim()
  if (!primary) return []
  const result = [primary]
  const seen = new Set([normalizeWorkspaceProjectKey(primary)])
  for (const root of thread?.runtimeWorkspaceRoots ?? []) {
    const trimmed = root.trim()
    const key = normalizeWorkspaceProjectKey(trimmed)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}
