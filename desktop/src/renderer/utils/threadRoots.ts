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
  const owned = new Set((thread?.runtimeWorkspaceRoots ?? []).map(normalizeWorkspaceProjectKey))
  return roots.filter((root, index) => index === 0 || owned.has(normalizeWorkspaceProjectKey(root)))
}
