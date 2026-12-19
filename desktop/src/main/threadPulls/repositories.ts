import { resolve, relative, isAbsolute, sep } from 'node:path'
import type { ForgePullSummary, ForgeRepo } from '../../shared/forgeReferences'
import { sameFilePath } from '../../shared/workspaceProjectKey'
import { forgeReferences, parseForgeRemoteUrl } from '../forgeReferences'
import { runGitCommand } from '../gitCommand'

export interface PullThread {
  cwd?: string | null
  effectiveWorkspacePath?: string | null
  configuration?: { cwd?: string | null } | null
  worktree?: { path?: string | null; branchName?: string | null; sourceWorkspacePath?: string | null } | null
  gitInfo?: { originUrl?: string | null; branch?: string | null } | null
  runtimeWorkspaceRoots?: readonly string[] | null
}

export interface PullWorkspace {
  workspacePath: string
  primaryFolder?: string
  secondaryFolders?: readonly string[]
  remote?: boolean
}

export interface PullRepository {
  repo: ForgeRepo
  checkoutPath: string
  branch: string | null
  primary: boolean
}

export function containsPath(root: string, file: string): boolean {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

export function pullWorkingDirectory(thread: PullThread, workspace: PullWorkspace): string {
  return thread.worktree?.path || thread.effectiveWorkspacePath || thread.cwd || thread.configuration?.cwd
    || workspace.primaryFolder || workspace.workspacePath
}

export async function threadRepositories(thread: PullThread, workspace: PullWorkspace): Promise<PullRepository[]> {
  const { worktree, configuration, gitInfo } = thread
  const cwd = pullWorkingDirectory(thread, workspace)
  if (workspace.remote) {
    const repo = gitInfo?.originUrl && parseForgeRemoteUrl(gitInfo.originUrl)
    return repo ? [{ repo, checkoutPath: cwd, branch: worktree?.branchName || gitInfo.branch || null, primary: true }] : []
  }

  const roots = [workspace.primaryFolder || workspace.workspacePath, ...(workspace.secondaryFolders ?? [])]
  const source = thread.cwd || configuration?.cwd || worktree?.sourceWorkspacePath || roots[0]
  const paths = roots.filter(root => !worktree?.path || !source || !sameFilePath(root, source))
  if (worktree?.path || roots.some(root => containsPath(root, cwd))) paths.unshift(cwd)
  const unique = paths.filter((path, i) => paths.findIndex(other => sameFilePath(path, other)) === i)
  const reads = await Promise.all(unique.map(async folder => {
    try {
      const { stdout } = await runGitCommand(folder, ['rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'])
      const [top, head] = stdout.trim().split(/\r?\n/)
      if (!top) return null
      const checkoutPath = unique.some(root => containsPath(root, top)) ? resolve(top) : resolve(folder)
      const repo = await forgeReferences.getWorkspaceRepo(checkoutPath, true)
      if (!repo) return null
      const branch = head && head !== 'HEAD' ? head : null
      return { repo, checkoutPath, branch, primary: sameFilePath(folder, cwd) }
    } catch {
      return null
    }
  }))
  const result: PullRepository[] = []
  for (const repo of reads) {
    if (repo && !result.some(existing => sameFilePath(existing.checkoutPath, repo.checkoutPath))) result.push(repo)
  }
  return result
}

export async function branchPull(repository: PullRepository): Promise<ForgePullSummary | null> {
  if (!repository.branch) return null
  const result = await forgeReferences.repoBranchPullRequest(repository.repo, repository.branch)
  return result.status === 'ready' ? result.ref : null
}
