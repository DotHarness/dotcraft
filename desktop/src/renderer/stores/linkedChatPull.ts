import type { ForgePullSummary } from '../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { useBranchPullRequest, useOriginBranchPullRequest } from './forgeRefStore'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'

export type PullChat = Pick<LinkedChatSummary, 'threadId' | 'projectId' | 'workspacePath' | 'git' | 'pulls'>

export function useLinkedChatPull(chat: PullChat): ForgePullSummary | null {
  const git = chat.git
  const originUrl = git?.originUrl ?? null
  const branch = git?.branch ?? null
  const worktreeBranch = git?.worktreeBranch ?? null
  const localGit = useWorkspaceProjectsStore((state) => {
    const project = state.projects.find((candidate) => candidate.projectId === chat.projectId)
    return project != null && project.kind !== 'remote' && project.kind !== 'chat'
  })
  const originPull = useOriginBranchPullRequest(originUrl, branch, Boolean(originUrl && branch))
  const pathPull = useBranchPullRequest(
    git?.worktreePath ?? chat.workspacePath,
    worktreeBranch,
    !originUrl && localGit && Boolean(worktreeBranch)
  )
  if (originUrl) return originPull
  return worktreeBranch ? pathPull : null
}
