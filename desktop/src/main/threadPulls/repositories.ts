import type { SessionItem } from '@dotcraft/sdk/contracts'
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

function containsPath(root: string, file: string): boolean {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function pullWorkingDirectory(thread: PullThread, workspace: PullWorkspace): string {
  return thread.worktree?.path || thread.effectiveWorkspacePath || thread.cwd || thread.configuration?.cwd
    || workspace.primaryFolder || workspace.workspacePath
}

function checkoutFolders(thread: PullThread, workspace: PullWorkspace, cwd: string): string[] {
  const { worktree, configuration } = thread
  const roots = [workspace.primaryFolder || workspace.workspacePath, ...(workspace.secondaryFolders ?? [])]
  const source = thread.cwd || configuration?.cwd || worktree?.sourceWorkspacePath || roots[0]
  const paths = roots.filter(root => !worktree?.path || !source || !sameFilePath(root, source))
  if (worktree?.path || roots.some(root => containsPath(root, cwd))) paths.unshift(cwd)
  return paths.filter((path, i) => paths.findIndex(other => sameFilePath(path, other)) === i)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function* activityPaths(items: SessionItem[]): Generator<string> {
  for (const { type, payload } of items) {
    if (!isObject(payload)) continue
    if (type === 'commandExecution' && typeof payload.workingDirectory === 'string') {
      yield payload.workingDirectory
    } else if (type === 'toolCall' && !payload.namespace && payload.toolName === 'Exec') {
      const args = payload.arguments
      if (isObject(args) && typeof args.workingDir === 'string') yield args.workingDir
    } else if (type === 'toolResult' && payload.success) {
      const data = payload.structuredContent
      if (!isObject(data) || data.kind !== 'fileChange' || !Array.isArray(data.changes)) continue
      for (const change of data.changes) {
        if (isObject(change) && typeof change.path === 'string') yield change.path
      }
    }
  }
}

export function workedCheckouts(items: SessionItem[], thread: PullThread, workspace: PullWorkspace): Set<string> {
  const worked = new Set<string>()
  if (workspace.remote || !workspace.secondaryFolders?.length) return worked
  const cwd = pullWorkingDirectory(thread, workspace)
  const folders = checkoutFolders(thread, workspace, cwd).sort((a, b) => b.length - a.length)
  for (const path of activityPaths(items)) {
    if (!path.trim()) continue
    const file = resolve(cwd, path)
    const match = folders.find(root => containsPath(root, file))
    if (match && !sameFilePath(match, cwd)) worked.add(resolve(match))
  }
  return worked
}

type ResolvedRepository = PullRepository & { folders: string[] }

export async function threadRepositories(thread: PullThread, workspace: PullWorkspace): Promise<ResolvedRepository[]> {
  const { worktree, gitInfo } = thread
  const cwd = pullWorkingDirectory(thread, workspace)
  if (workspace.remote) {
    const repo = gitInfo?.originUrl && parseForgeRemoteUrl(gitInfo.originUrl)
    return repo ? [{ repo, folders: [], checkoutPath: cwd, branch: worktree?.branchName || gitInfo.branch || null, primary: true }] : []
  }

  const unique = checkoutFolders(thread, workspace, cwd)
  const reads = await Promise.all(unique.map(async folder => {
    try {
      const { stdout } = await runGitCommand(folder, ['rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'])
      const [top, head] = stdout.trim().split(/\r?\n/)
      if (!top) return null
      const checkoutPath = unique.some(root => containsPath(root, top)) ? resolve(top) : resolve(folder)
      const repo = await forgeReferences.getWorkspaceRepo(checkoutPath, true)
      if (!repo) return null
      const branch = head && head !== 'HEAD' ? head : null
      return { repo, checkoutPath, branch, primary: sameFilePath(folder, cwd), folders: [folder] }
    } catch {
      return null
    }
  }))
  const result: ResolvedRepository[] = []
  for (const repo of reads) {
    if (!repo) continue
    const existing = result.find(entry => sameFilePath(entry.checkoutPath, repo.checkoutPath))
    if (existing) existing.folders.push(...repo.folders)
    else result.push(repo)
  }
  return result
}

export async function branchPull(repository: PullRepository): Promise<ForgePullSummary | null> {
  if (!repository.branch) return null
  const result = await forgeReferences.repoBranchPullRequest(repository.repo, repository.branch)
  return result.status === 'ready' ? result.ref : null
}
