import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SessionItem } from '@dotcraft/sdk/contracts'
import { forgePullKey, parseForgeRefUrl, type ForgeRefTarget } from '../../shared/forgeReferences'
import { sameFilePath } from '../../shared/workspaceProjectKey'
import { workedCheckouts, type PullThread, type PullWorkspace } from './repositories'
import type { RemovedThreadPulls } from '../../shared/threadPulls'

type Removals = Record<string, Record<string, string>>

export class ThreadPullRemovals {
  private removals: Removals
  private workedRoots: Record<string, string[]>

  constructor(
    private readonly filePath: string,
    private readonly onChanged: () => void,
    private readonly onCheckoutsChanged: (threadId: string) => void
  ) {
    try {
      const saved = JSON.parse(readFileSync(filePath, 'utf8'))
      this.removals = saved.removals ?? {}
      this.workedRoots = saved.workedRoots ?? {}
    } catch {
      this.removals = {}
      this.workedRoots = {}
    }
  }

  view(): RemovedThreadPulls {
    return Object.fromEntries(Object.entries(this.removals).map(([threadId, pulls]) => [threadId, Object.keys(pulls)]))
  }

  remove(threadId: string, pull: ForgeRefTarget): void {
    this.removals[threadId] = { ...this.removals[threadId], [forgePullKey(pull)]: new Date().toISOString() }
    this.save(threadId)
  }

  restore(threadId: string, pull: ForgeRefTarget): void {
    const key = forgePullKey(pull)
    if (!this.removals[threadId]?.[key]) return
    delete this.removals[threadId][key]
    this.save(threadId)
  }

  workedIn(threadId: string, checkoutPath: string): boolean {
    return this.workedRoots[threadId]?.some(root => sameFilePath(root, checkoutPath)) ?? false
  }

  observeItems(threadId: string, items: SessionItem[], thread: PullThread, workspace: PullWorkspace): void {
    let addedRoot = false
    for (const root of workedCheckouts(items, thread, workspace)) {
      if (this.workedIn(threadId, root)) continue
      const roots = this.workedRoots[threadId] ??= []
      roots.push(root)
      addedRoot = true
    }

    const removed = this.removals[threadId]
    let restored = false
    if (removed) {
      for (const { type, payload, createdAt } of items) {
        if (type !== 'userMessage' || !payload || typeof payload !== 'object' || Array.isArray(payload)) continue
        if (payload.triggerKind || typeof payload.text !== 'string') continue
        for (const [url] of payload.text.matchAll(/https:\/\/[\w.-]+\/[\w./-]+\/(?:pull|merge_requests)\/\d+\b/gi)) {
          const target = parseForgeRefUrl(url)
          if (target?.kind !== 'pull') continue
          const key = forgePullKey(target)
          if (removed[key] && Date.parse(createdAt) > Date.parse(removed[key])) {
            delete removed[key]
            restored = true
          }
        }
      }
    }
    if (addedRoot || restored) this.save(restored ? threadId : undefined)
    if (addedRoot) this.onCheckoutsChanged(threadId)
  }

  private save(changedThread?: string): void {
    if (changedThread) {
      if (!Object.keys(this.removals[changedThread]).length) delete this.removals[changedThread]
      this.onChanged()
    }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ removals: this.removals, workedRoots: this.workedRoots }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[threadPulls] failed to save removed pull requests', error)
    }
  }
}
