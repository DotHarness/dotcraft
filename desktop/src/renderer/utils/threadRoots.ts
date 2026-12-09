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
