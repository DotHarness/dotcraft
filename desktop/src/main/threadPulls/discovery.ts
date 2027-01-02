import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import type { DesktopAppServerClient } from '../DesktopAppServerClient'
import { forgeReferences } from '../forgeReferences'
import {
  forgePullKey, parseForgeRefUrl, sameForgeRepo, type ForgePullSummary, type ForgeRefTarget
} from '../../shared/forgeReferences'
import type { ThreadPullRemovals } from './removals'
import { branchPull, threadRepositories, type PullThread, type PullWorkspace } from './repositories'

type Client = Pick<DesktopAppServerClient, 'sendRequest'>
type AttachmentPage = ClientRequestMethods['thread/attachment/list']['result']

export async function discoverThreadPulls(
  client: Client, threadId: string, workspace: PullWorkspace, watches: readonly ForgeRefTarget[],
  removals: ThreadPullRemovals
): Promise<ForgePullSummary[]> {
  const { thread } = await client.sendRequest<{ thread: PullThread }>('thread/read', { threadId })
  const repos = await threadRepositories(thread, workspace)
  if (!repos.length && !watches.length) return []

  const targets = new Map<string, ForgeRefTarget>()
  let cursor: string | null = null
  do {
    const page: AttachmentPage | null = await client.sendRequest<AttachmentPage>('thread/attachment/list', {
      threadId, cursor, limit: 100
    }).catch(() => null)
    if (!page) break
    for (const { attachmentType, payload } of page.data) {
      if (attachmentType !== 'pull_request' || !payload || typeof payload !== 'object' || Array.isArray(payload)) continue
      const target = typeof payload.url === 'string' && parseForgeRefUrl(payload.url)
      if (target && target.kind === 'pull' && repos.some(({ repo }) => sameForgeRepo(target, repo))) {
        targets.set(forgePullKey(target), target)
      }
    }
    cursor = page.nextCursor
  } while (cursor !== null)
  for (const target of watches) targets.set(forgePullKey(target), target)

  const branches = repos.filter(repo => repo.primary || repo.folders.some(folder => removals.workedIn(threadId, folder)))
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
