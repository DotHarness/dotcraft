import type { DesktopAppServerClient } from '../DesktopAppServerClient'
import { forgeReferences } from '../forgeReferences'
import {
  forgePullKey, sameForgeRepo, type ForgePullSummary, type ForgeRefTarget
} from '../../shared/forgeReferences'
import { associatedRepositories, collectPullEvidence, type PullEvidence, type PullTurn } from './associations'
import type { ThreadPullRemovals } from './removals'
import { branchPull, pullWorkingDirectory, threadRepositories, type PullThread, type PullWorkspace } from './repositories'

type Client = Pick<DesktopAppServerClient, 'sendRequest'>
interface HistoryPage {
  data: PullTurn[]
  nextCursor?: string | null
}

interface EvidenceCache {
  revision: string
  evidence: PullEvidence
  latest?: string
}

const histories = new WeakMap<Client, Map<string, EvidenceCache>>()

async function readEvidence(client: Client, threadId: string, revision: string): Promise<PullEvidence> {
  let cache = histories.get(client)
  if (!cache) histories.set(client, cache = new Map())
  const prior = cache.get(threadId)
  if (revision && prior?.revision === revision) return prior.evidence

  const targets = new Map<string, ForgeRefTarget>()
  const paths = new Set<string>()
  const linkedAt = new Map<string, string>()
  const link = (links: ReadonlyMap<string, string>): void => {
    for (const [key, at] of links) if (at > (linkedAt.get(key) ?? '')) linkedAt.set(key, at)
  }
  let latest: string | undefined
  let cursor: string | undefined
  do {
    const page: HistoryPage = await client.sendRequest('thread/turns/list', {
      threadId, sortDirection: 'descending', itemsView: 'summary', summaryTools: [{ name: 'Exec' }],
      limit: prior ? 5 : 20, cursor
    })
    const completed = page.data.filter(turn => ['completed', 'cancelled', 'failed'].includes(turn.status))
    if (completed.length !== page.data.length) revision = ''
    latest ??= completed[0]?.id
    const boundary = completed.findIndex(turn => turn.id === prior?.latest)
    const delta = collectPullEvidence(boundary < 0 ? completed : completed.slice(0, boundary))
    for (const target of delta.targets) targets.set(forgePullKey(target), target)
    for (const path of delta.paths) paths.add(path)
    link(delta.linkedAt)
    if (prior && boundary >= 0) {
      for (const target of prior.evidence.targets) targets.set(forgePullKey(target), target)
      for (const path of prior.evidence.paths) paths.add(path)
      link(prior.evidence.linkedAt)
      break
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  const evidence = { paths: [...paths], targets: [...targets.values()], linkedAt }
  cache.set(threadId, { revision, evidence, latest })
  return evidence
}

export async function discoverThreadPulls(
  client: Client, threadId: string, workspace: PullWorkspace, watches: readonly ForgeRefTarget[],
  removals: ThreadPullRemovals
): Promise<ForgePullSummary[]> {
  const { thread } = await client.sendRequest<{ thread: PullThread & { lastActiveAt: string } }>('thread/read', { threadId })
  const repos = await threadRepositories(thread, workspace)
  if (!repos.length && !watches.length) return []
  const evidence = await readEvidence(client, threadId, thread.lastActiveAt).catch(() => ({ targets: [], paths: [], linkedAt: new Map() }))
  removals.restoreLinked(threadId, evidence.linkedAt)
  const branches = associatedRepositories(repos, evidence, pullWorkingDirectory(thread, workspace))
  const targets = new Map<string, ForgeRefTarget>()
  for (const target of evidence.targets) {
    if (repos.some(({ repo }) => sameForgeRepo(target, repo))) targets.set(forgePullKey(target), target)
  }
  for (const target of watches) targets.set(forgePullKey(target), target)

  const rows = new Map<string, ForgePullSummary>()
  const pulls = await Promise.all(branches.map(repository => branchPull(repository).catch(() => null)))
  pulls.forEach((pull, index) => {
    if (!pull) return
    const key = forgePullKey(pull)
    if (branches[index].primary || targets.has(key) || (pull.state !== 'closed' && pull.state !== 'merged')) rows.set(key, pull)
  })
  const missing = [...targets].filter(([key]) => !rows.has(key))
  const refs = await Promise.all(missing.map(([, target]) => forgeReferences.getReferenceSummary(target).catch(() => null)))
  for (const result of refs) {
    if (result?.status === 'ready' && result.ref.kind === 'pull') rows.set(forgePullKey(result.ref), result.ref)
  }
  return [...rows.values()]
}
