import { forgeRefNumberLabel, isForgeRefNumber, parseForgeRefUrl, sameForgeRepo, type ForgeRefTarget } from '../../shared/forgeReferences'
import {
  AUTO_FIX_REACHES,
  DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS,
  DEFAULT_AUTO_FIX_REACH,
  type AutoFixNewPullRequests,
  type AutoFixReach
} from '../../shared/pullRequestAutoFix'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'
import type { DynamicToolCallResult } from '../desktopRuntimeThreadTools'
import { branchPull, threadRepositories, type PullRepository, type PullThread } from '../threadPulls/repositories'
import type { ThreadTaskConnection } from '../threadTasks/childThreads'
import { personTookPart, type OriginTurn } from '../threadTasks/turnOrigins'
import type { DesktopPullWatches } from './pullWatchService'
import type { PullWatch, PullWatchChat } from './pullWatchStore'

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
    description: 'Pull request or merge request number. Defaults to the sole watch or unique branch request.'
  },
  url: {
    type: 'string',
    description: 'Pull request or merge request URL instead of a number. Required for ambiguous targets.'
  },
  reach: {
    type: 'string',
    enum: ['fix', 'push', 'reply'],
    description: 'Optional limit on how far Auto-fix goes: fix (local edits only), push (commit and push), or reply (also reply and resolve fixed review threads).'
  }
}

const REACH_RANK: Record<AutoFixReach, number> = { fix: 0, push: 1, reply: 2 }
const AMBIGUOUS_PULL = 'More than one pull request could match. Specify the pull request URL.'

interface CallingTurnWire extends OriginTurn {
  id?: string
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

type PullSelector = ForgeRefTarget | number | undefined

async function matchingBranches(repositories: PullRepository[], number?: number) {
  const branches = await Promise.all(repositories.map(async repository => {
    const pull = await branchPull(repository)
    if (!pull || pull.state === 'closed' || pull.state === 'merged' || !sameForgeRepo(repository.repo, pull) || (number !== undefined && pull.number !== number)) return null
    return { repository, number: pull.number }
  }))
  return branches.filter(match => match !== null)
}

async function selectCheckout(repositories: PullRepository[], selector: PullSelector) {
  const candidates = typeof selector === 'object'
    ? repositories.filter(({ repo }) => sameForgeRepo(repo, selector))
    : repositories
  if (!candidates.length) throw new Error('No matching repository checkout is available in this chat.')

  const number = typeof selector === 'number' ? selector : selector?.number
  if (number !== undefined && candidates.length === 1) return { repository: candidates[0], number }

  const matches = await matchingBranches(candidates, number)
  if (matches.length === 1) return matches[0]
  if (typeof selector === 'object') throw new Error('Could not identify a single checkout for this pull request.')
  if (!matches.length && number === undefined) throw new Error('No pull request found for the current branches.')
  throw new Error(AMBIGUOUS_PULL)
}

async function readPullWorkspace(connection: ThreadTaskConnection, threadId: string) {
  const { thread } = await connection.request<{ thread?: PullThread & { displayName?: string | null } }>('thread/read', { threadId })
  if (!thread) throw new Error('Chat not found.')

  const { workspacePath, project, remote } = connection
  const workspace = remote ? undefined : connection.getProjectWorkspace?.()
  const repositories = await threadRepositories(thread, {
    workspacePath,
    primaryFolder: workspace?.cwd ?? project?.primaryFolder,
    secondaryFolders: workspace?.runtimeWorkspaceRoots.filter(root => root !== workspace.cwd) ?? project?.secondaryFolders,
    remote
  })
  return { repositories, title: thread.displayName?.trim() || threadId }
}

export async function resolvePullCheckout(
  connection: ThreadTaskConnection,
  threadId: string,
  selector: PullSelector
): Promise<{ chat: PullWatchChat; pull: ForgeRefTarget }> {
  const { workspacePath, project, remote } = connection
  const { repositories, title } = await readPullWorkspace(connection, threadId)
  const { repository, number } = await selectCheckout(repositories, selector)
  return {
    chat: {
      threadId,
      projectId: project?.id ?? workspacePath,
      projectName: project?.name ?? workspacePath,
      workspacePath,
      checkoutPath: repository.checkoutPath,
      title,
      ...(remote ? { remote: true } : {})
    },
    pull: { ...repository.repo, kind: 'pull', number }
  }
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
  if (args.pullRequest !== undefined && !isForgeRefNumber(args.pullRequest)) {
    return fail('InvalidArguments', 'pullRequest must be a positive integer.')
  }
  if (args.url !== undefined && args.pullRequest !== undefined) {
    return fail('InvalidArguments', 'Specify either url or pullRequest.')
  }
  const urlTarget = typeof args.url === 'string' ? parseForgeRefUrl(args.url) : null
  if (args.url !== undefined && urlTarget?.kind !== 'pull') {
    return fail('InvalidArguments', 'url must be a pull request or merge request URL.')
  }

  const { pullWatches } = host
  const matches = pullWatches.watchesForThread(threadId).filter(({ pull }) => urlTarget
    ? sameForgeRepo(pull, urlTarget) && pull.number === urlTarget.number
    : args.pullRequest === undefined || pull.number === args.pullRequest
  )
  if (matches.length > 1) return fail('AmbiguousPullRequest', AMBIGUOUS_PULL)
  const existing = matches[0]
  if (!args.enabled) {
    const stopped = existing ? pullWatches.disable(threadId, existing.pull) : false
    return ok({ enabled: false, stopped })
  }

  const prefs = host.getPreferences()
  const defaultReach = prefs.reach ?? DEFAULT_AUTO_FIX_REACH
  const newPullRequests = prefs.newPullRequests ?? DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS
  const targetReach: AutoFixReach = args.reach ?? existing?.reach ?? defaultReach
  const narrowingOnly = existing && REACH_RANK[targetReach] <= REACH_RANK[existing.reach]

  if (!narrowingOnly) {
    const { authorized, isAutoFixTurn } = await isAuthorizedByPerson(connection, threadId, caller.turnId)
    const allowedByStandingSetting = !isAutoFixTurn
      && newPullRequests === 'on'
      && !existing
      && REACH_RANK[targetReach] <= REACH_RANK[defaultReach]
    if (!authorized && !allowedByStandingSetting) {
      return fail(
        'UnauthorizedAutoFixChange',
        'Turning Auto-fix on or widening its reach requires a Turn the person took part in.'
      )
    }
  }

  let target: { chat: PullWatchChat; pull: ForgeRefTarget }
  try {
    if (existing) {
      if (args.pullRequest !== undefined) {
        const { repositories } = await readPullWorkspace(connection, threadId)
        const others = repositories.filter(({ repo }) => !sameForgeRepo(repo, existing.pull))
        const conflicts = await matchingBranches(others, args.pullRequest)
        if (conflicts.length) return fail('AmbiguousPullRequest', AMBIGUOUS_PULL)
      }
      const updated = pullWatches.setReach(threadId, existing.pull, targetReach)
      return updated ? ok(summarizeWatch(updated)) : fail('PullRequestNotFound', 'This pull request is no longer watched.')
    }
    target = await resolvePullCheckout(connection, threadId, urlTarget ?? args.pullRequest)
  } catch (error) {
    return fail('PullRequestNotFound', error instanceof Error ? error.message : String(error))
  }
  try {
    const watch = await pullWatches.enable({
      ...target,
      reach: targetReach,
      connection: { projectId: target.chat.projectId, request: (method, params) => connection.request(method, params) }
    })
    return ok(summarizeWatch(watch))
  } catch (error) {
    return fail('AutoFixUnavailable', error instanceof Error ? error.message : String(error))
  }
}
