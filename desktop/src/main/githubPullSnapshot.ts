import type { ForgeRefFailure, ForgeRefTarget } from '../shared/forgeReferences'
import { byCreation, mergeChecksByName, type PullCheck, type PullCheckState, type PullComment, type PullSnapshotResult } from './pullSnapshot'

export type GraphqlOutcome<T> = { ok: true; data: T } | { ok: false; failure: ForgeRefFailure }
export type GithubGraphql = <T>(query: string, variables: Record<string, unknown>) => Promise<GraphqlOutcome<T>>

const MAX_PAGES = 10
const COMMENT_FIELDS = 'id databaseId url body authorAssociation author { __typename login }'

const SNAPSHOT_QUERY = `query($owner: String!, $name: String!, $number: Int!, $checks: String, $threads: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    viewerPermission
    pullRequest(number: $number) {
      url state baseRefName isCrossRepository mergeable author { login }
      commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100, after: $checks) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on CheckRun { name status conclusion detailsUrl startedAt checkSuite { workflowRun { event workflow { name } } } }
          ... on StatusContext { context state targetUrl }
        }
      } } } } }
      reviewThreads(first: 100, after: $threads) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved path line originalLine comments(last: 50) { nodes { createdAt ${COMMENT_FIELDS} } } }
      }
      reviews(last: 100) { nodes { createdAt: submittedAt ${COMMENT_FIELDS} } }
      comments(last: 100) { nodes { createdAt ${COMMENT_FIELDS} } }
    }
  }
}`

const PUSH_PERMISSIONS = new Set(['ADMIN', 'MAINTAIN', 'WRITE'])
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])
const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'])

interface Page<T> {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
  nodes?: Array<T | null>
}

interface CheckNode {
  __typename: string
  name?: string
  status?: string
  conclusion?: string | null
  detailsUrl?: string | null
  startedAt?: string | null
  checkSuite?: { workflowRun?: { event?: string; workflow?: { name?: string } } | null } | null
  context?: string
  state?: string
  targetUrl?: string | null
}

interface CommentNode {
  id: string
  databaseId?: number | null
  url: string
  body: string
  createdAt: string | null
  authorAssociation: string
  author: { __typename: string; login: string } | null
}

interface ThreadNode {
  id?: string
  isResolved: boolean
  path: string
  line: number | null
  originalLine: number | null
  comments: Page<CommentNode>
}

interface SnapshotData {
  viewer: { login: string }
  repository: {
    viewerPermission: string | null
    pullRequest: {
      url: string
      state: string
      baseRefName?: string | null
      isCrossRepository: boolean
      mergeable: string
      author: { login: string } | null
      commits: Page<{ commit: { oid: string; statusCheckRollup: { contexts: Page<CheckNode> } | null } }>
      reviewThreads: Page<ThreadNode>
      reviews: Page<CommentNode>
      comments: Page<CommentNode>
    } | null
  } | null
}

function nodesOf<T>(page: Page<T> | undefined): T[] {
  return (page?.nodes ?? []).filter((node): node is T => node != null)
}

function runState(node: CheckNode): PullCheckState {
  if (node.status !== 'COMPLETED') return 'pending'
  return FAILED_CONCLUSIONS.has(node.conclusion ?? '') ? 'failed' : 'done'
}

function contextState(state: string | undefined): PullCheckState {
  if (state === 'FAILURE' || state === 'ERROR') return 'failed'
  return state === 'SUCCESS' ? 'done' : 'pending'
}

function checksFrom(nodes: CheckNode[], pullUrl: string): PullCheck[] {
  const checks: PullCheck[] = []
  const latestRuns = new Map<string, { startedAt: string; check: PullCheck }>()
  for (const node of nodes) {
    if (node.__typename === 'StatusContext') {
      checks.push({ name: node.context ?? '', url: node.targetUrl || pullUrl, state: contextState(node.state) })
      continue
    }
    const run = node.checkSuite?.workflowRun
    const workflow = run?.workflow?.name
    const name = workflow ? `${workflow} / ${node.name ?? ''}` : node.name ?? ''
    const key = JSON.stringify([run?.event, name])
    // A rerun that has not started yet has no start time and replaces the runs before it.
    const startedAt = node.startedAt ?? '9999'
    const known = latestRuns.get(key)
    if (known && known.startedAt > startedAt) continue
    latestRuns.set(key, {
      startedAt,
      check: {
        name,
        url: node.detailsUrl || pullUrl,
        state: runState(node),
        ...(workflow ? { group: workflow } : {})
      }
    })
  }
  return mergeChecksByName([...checks, ...[...latestRuns.values()].map((entry) => entry.check)])
}

export async function readGithubPullSnapshot(graphql: GithubGraphql, target: ForgeRefTarget): Promise<PullSnapshotResult> {
  const [owner, name] = target.path.split('/')
  const checkNodes: CheckNode[] = []
  const threadNodes: ThreadNode[] = []
  let checksCursor: string | null = null
  let threadsCursor: string | null = null
  let commit = ''

  for (let page = 0; page < MAX_PAGES; page++) {
    const outcome: GraphqlOutcome<SnapshotData> = await graphql<SnapshotData>(SNAPSHOT_QUERY, {
      owner,
      name,
      number: target.number,
      checks: checksCursor,
      threads: threadsCursor
    })
    if (!outcome.ok) return outcome.failure
    const data: SnapshotData = outcome.data
    const { viewer, repository } = data
    const pull = repository?.pullRequest
    if (!pull) return { status: 'error', error: 'unavailable' }
    if (pull.state !== 'OPEN') return { status: 'ended' }

    const head = nodesOf(pull.commits)[0]?.commit
    // A push between two pages would mix the checks of two commits.
    if (!head || (commit && head.oid !== commit)) return { status: 'error', error: 'unavailable' }
    commit = head.oid

    const contexts = head.statusCheckRollup?.contexts
    checkNodes.push(...nodesOf(contexts))
    threadNodes.push(...nodesOf(pull.reviewThreads))
    checksCursor = contexts?.pageInfo?.endCursor ?? checksCursor
    threadsCursor = pull.reviewThreads.pageInfo?.endCursor ?? threadsCursor
    if (contexts?.pageInfo?.hasNextPage || pull.reviewThreads.pageInfo?.hasNextPage) continue

    const toComment = (
      node: CommentNode,
      kind: NonNullable<PullComment['kind']>,
      thread: PullComment['thread'],
      threadId?: string
    ): PullComment => ({
      id: node.id,
      kind,
      ...(node.databaseId ? { replyId: String(node.databaseId) } : {}),
      ...(threadId ? { threadId } : {}),
      source: node.author?.login === viewer.login
        ? 'own'
        : node.author?.__typename === 'Bot' || TRUSTED_ASSOCIATIONS.has(node.authorAssociation) ? 'trusted' : 'outside',
      author: node.author?.login ?? 'ghost',
      body: node.body,
      url: node.url,
      createdAt: node.createdAt ?? '',
      thread
    })
    const comments = [
      ...threadNodes.flatMap((thread) =>
        nodesOf(thread.comments).map((node) =>
          toComment(node, 'inline', { resolved: thread.isResolved, path: thread.path, line: thread.line ?? thread.originalLine }, thread.id)
        )
      ),
      ...nodesOf(pull.reviews).map((node) => toComment(node, 'review', null)),
      ...nodesOf(pull.comments).map((node) => toComment(node, 'comment', null))
    ]
    return {
      status: 'ready',
      snapshot: {
        url: pull.url,
        commit,
        ...(pull.baseRefName ? { baseRef: pull.baseRefName } : {}),
        fromFork: pull.isCrossRepository,
        openedByViewer: pull.author?.login === viewer.login,
        canPush: PUSH_PERMISSIONS.has(repository.viewerPermission ?? ''),
        conflict: pull.mergeable === 'UNKNOWN' ? null : pull.mergeable === 'CONFLICTING',
        checks: checksFrom(checkNodes, pull.url),
        comments: comments.filter((comment) => comment.body.trim()).sort(byCreation)
      }
    }
  }
  return { status: 'error', error: 'unavailable' }
}
