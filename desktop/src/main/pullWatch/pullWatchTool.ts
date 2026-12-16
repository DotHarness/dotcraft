import { forgeRefNumberLabel, type ForgeRefTarget } from '../../shared/forgeReferences'
import {
  AUTO_FIX_REACHES,
  DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS,
  DEFAULT_AUTO_FIX_REACH,
  type AutoFixNewPullRequests,
  type AutoFixReach
} from '../../shared/pullRequestAutoFix'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'
import type { DynamicToolCallResult } from '../desktopRuntimeThreadTools'
import { forgeReferences, parseForgeRemoteUrl } from '../forgeReferences'
import { runGitCommand } from '../gitCommand'
import type { ThreadTaskConnection } from '../threadTasks/childThreads'
import { personTookPart, type OriginTurn } from '../threadTasks/turnOrigins'
import type { DesktopPullWatches } from './pullWatchService'
import type { PullWatch } from './pullWatchStore'

export const SET_PULL_REQUEST_AUTO_FIX_TOOL = 'SetPullRequestAutoFix'

export const SET_PULL_REQUEST_AUTO_FIX_DESCRIPTION =
  'Turn Pull Request Auto-fix on or off for this chat, or change how far it goes (fix, push, or reply).'

export const SET_PULL_REQUEST_AUTO_FIX_PROPERTIES = {
  enabled: {
    type: 'boolean',
    description: 'True to turn Auto-fix on (or update reach), false to stop watching.'
  },
  pullRequest: {
    type: 'integer',
    description: "Optional pull request or merge request number in this workspace's origin repository. Defaults to the current branch's pull request."
  },
  reach: {
    type: 'string',
    enum: ['fix', 'push', 'reply'],
    description: 'Optional limit on how far Auto-fix goes: fix (local edits only), push (commit and push), or reply (also reply and resolve fixed review threads).'
  }
}

const REACH_RANK: Record<AutoFixReach, number> = { fix: 0, push: 1, reply: 2 }

interface CallingTurnWire extends OriginTurn {
  id?: string
}

interface ThreadReadWire {
  displayName?: string | null
  gitInfo?: { branch?: string | null; originUrl?: string | null } | null
  worktree?: { branchName?: string | null; path?: string | null } | null
}

export interface PullWatchToolHost {
  pullWatches: DesktopPullWatches
  getPreferences(): { newPullRequests: AutoFixNewPullRequests; reach: AutoFixReach }
}

function isReach(value: unknown): value is AutoFixReach {
  return typeof value === 'string' && (AUTO_FIX_REACHES as readonly string[]).includes(value)
}

function ok(payload: Record<string, unknown>): DynamicToolCallResult {
  return {
    success: true,
    contentItems: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload
  }
}

function fail(errorCode: string, errorMessage: string): DynamicToolCallResult {
  return { success: false, errorCode, errorMessage }
}

async function readCallingTurn(
  connection: { request<T = unknown>(method: string, params?: unknown): Promise<T> },
  threadId: string,
  turnId: string
): Promise<CallingTurnWire | null> {
  try {
    const result = await connection.request<{ data?: CallingTurnWire[] }>('thread/turns/list', {
      threadId,
      itemsView: 'summary',
      sortDirection: 'descending',
      limit: 20
    })
    return result.data?.find(turn => turn.id === turnId) ?? null
  } catch {
    return null
  }
}

async function isAuthorizedByPerson(
  connection: ThreadTaskConnection,
  threadId: string,
  turnId: string | undefined
): Promise<{ authorized: boolean; isAutoFixTurn: boolean }> {
  if (!turnId) return { authorized: false, isAutoFixTurn: false }
  const turn = await readCallingTurn(connection, threadId, turnId)
  if (!turn) return { authorized: false, isAutoFixTurn: false }
  return {
    authorized: personTookPart(turn),
    isAutoFixTurn: turn.turnTrigger === DESKTOP_TURN_TRIGGERS.pullRequestAutoFix
  }
}

async function currentGitBranch(cwd: string): Promise<string | null> {
  try {
    const branch = (await runGitCommand(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    return branch && branch !== 'HEAD' ? branch : null
  } catch {
    return null
  }
}

async function resolvePullTarget(
  thread: ThreadReadWire,
  workspacePath: string,
  pullRequestNumber: number | undefined
): Promise<ForgeRefTarget> {
  const effectivePath = thread.worktree?.path?.trim() || workspacePath
  const repo = (thread.gitInfo?.originUrl ? parseForgeRemoteUrl(thread.gitInfo.originUrl) : null)
    ?? (await forgeReferences.getWorkspaceRepo(effectivePath))
  if (!repo) throw new Error('This workspace does not have a GitHub or GitLab origin remote.')

  if (pullRequestNumber !== undefined) {
    return { ...repo, kind: 'pull', number: pullRequestNumber }
  }
  const branch = thread.worktree?.branchName?.trim()
    || thread.gitInfo?.branch?.trim()
    || (await currentGitBranch(effectivePath))
  if (!branch) throw new Error('Could not determine the current Git branch for this chat.')
  const branchPull = await forgeReferences.getBranchPullRequest(effectivePath, branch)
  if (branchPull.status !== 'ready') throw new Error(`No open pull request found for branch '${branch}'.`)
  return { ...repo, kind: 'pull', number: branchPull.ref.number }
}

function summarizeWatch(watch: PullWatch): Record<string, unknown> {
  const state = 'reason' in watch.progress ? `${watch.progress.state} (${watch.progress.reason})` : watch.progress.state
  return {
    enabled: true,
    pullRequest: forgeRefNumberLabel(watch.pull),
    url: watch.url,
    reach: watch.reach,
    state
  }
}

export async function setPullRequestAutoFixTool(
  connection: ThreadTaskConnection,
  host: PullWatchToolHost | undefined,
  args: Record<string, unknown>,
  caller: { threadId?: string; turnId?: string }
): Promise<DynamicToolCallResult> {
  if (!host) return fail('AutoFixUnavailable', 'Pull Request Auto-fix is not available in this window.')
  const threadId = caller.threadId
  if (!threadId) return fail('InvalidContext', 'Missing calling thread.')
  if (typeof args.enabled !== 'boolean') {
    return fail('InvalidArguments', 'enabled must be a boolean.')
  }
  if (args.reach !== undefined && !isReach(args.reach)) {
    return fail('InvalidArguments', 'reach must be one of: fix, push, reply.')
  }
  const pullNumber = args.pullRequest === undefined ? undefined
    : typeof args.pullRequest === 'number' && Number.isInteger(args.pullRequest) && args.pullRequest > 0
      ? args.pullRequest
      : null
  if (pullNumber === null) {
    return fail('InvalidArguments', 'pullRequest must be a positive integer.')
  }

  const { pullWatches } = host
  if (!args.enabled) {
    const removed = pullWatches.disable(threadId)
    return ok({ enabled: false, stopped: removed })
  }

  const prefs = host.getPreferences()
  const defaultReach = prefs.reach ?? DEFAULT_AUTO_FIX_REACH
  const newPullRequests = prefs.newPullRequests ?? DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS
  const existing = pullWatches.watchForThread(threadId)
  const targetReach: AutoFixReach = args.reach ?? existing?.reach ?? defaultReach

  const threadRes = await connection.request<{ thread?: ThreadReadWire }>('thread/read', { threadId })
  const thread = threadRes.thread ?? {}
  let target: ForgeRefTarget
  try {
    target = await resolvePullTarget(thread, connection.workspacePath, pullNumber)
  } catch (error) {
    return fail('PullRequestNotFound', error instanceof Error ? error.message : String(error))
  }

  const sameWatchedPull = existing !== undefined
    && existing.pull.provider === target.provider
    && existing.pull.host.toLowerCase() === target.host.toLowerCase()
    && existing.pull.path.toLowerCase() === target.path.toLowerCase()
    && existing.pull.number === target.number
  const narrowingOnly = sameWatchedPull && REACH_RANK[targetReach] <= REACH_RANK[existing.reach]

  if (!narrowingOnly) {
    const { authorized, isAutoFixTurn } = await isAuthorizedByPerson(connection, threadId, caller.turnId)
    const allowedByStandingSetting = !isAutoFixTurn
      && newPullRequests === 'on'
      && !sameWatchedPull
      && REACH_RANK[targetReach] <= REACH_RANK[defaultReach]
    if (!authorized && !allowedByStandingSetting) {
      return fail(
        'UnauthorizedAutoFixChange',
        'Turning Auto-fix on or widening its reach requires a Turn the person took part in.'
      )
    }
  }

  if (sameWatchedPull) {
    const updated = pullWatches.setReach(threadId, targetReach)!
    return ok(summarizeWatch(updated))
  }

  const projectId = connection.project?.id ?? connection.workspacePath
  const projectName = connection.project?.name ?? connection.workspacePath
  try {
    const watch = await pullWatches.enable({
      chat: {
        threadId,
        projectId,
        projectName,
        workspacePath: connection.workspacePath,
        title: thread.displayName?.trim() || threadId,
        ...(connection.remote ? { remote: true } : {})
      },
      pull: target,
      reach: targetReach,
      connection: { projectId, request: (method, params) => connection.request(method, params) }
    })
    return ok(summarizeWatch(watch))
  } catch (error) {
    return fail('AutoFixUnavailable', error instanceof Error ? error.message : String(error))
  }
}
