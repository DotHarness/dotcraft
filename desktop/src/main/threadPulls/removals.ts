import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { forgePullKey, type ForgeRefTarget } from '../../shared/forgeReferences'
import type { RemovedThreadPulls } from '../../shared/threadPulls'

type Removals = Record<string, Record<string, string>>

export class ThreadPullRemovals {
  private removals: Removals

  constructor(private readonly filePath: string, private readonly onChanged: () => void) {
    try {
      this.removals = (JSON.parse(readFileSync(filePath, 'utf8')) as { removals?: Removals }).removals ?? {}
    } catch {
      this.removals = {}
    }
  }

  view(): RemovedThreadPulls {
    return Object.fromEntries(Object.entries(this.removals).map(([threadId, pulls]) => [threadId, Object.keys(pulls)]))
  }

  remove(threadId: string, pull: ForgeRefTarget): void {
    this.removals[threadId] = { ...this.removals[threadId], [forgePullKey(pull)]: new Date().toISOString() }
    this.save()
  }

  restore(threadId: string, pull: ForgeRefTarget): void {
    this.restoreKeys(threadId, [forgePullKey(pull)])
  }

  restoreLinked(threadId: string, linkedAt: ReadonlyMap<string, string>): void {
    const removed = this.removals[threadId] ?? {}
    this.restoreKeys(threadId, Object.keys(removed).filter(key => {
      const linked = linkedAt.get(key)
      return linked !== undefined && Date.parse(linked) > Date.parse(removed[key])
    }))
  }

  private restoreKeys(threadId: string, keys: string[]): void {
    const removed = this.removals[threadId]
    const known = keys.filter(key => removed?.[key])
    if (!known.length) return
    for (const key of known) delete removed[key]
    if (!Object.keys(removed).length) delete this.removals[threadId]
    this.save()
  }

  private save(): void {
    this.onChanged()
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ removals: this.removals }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[threadPulls] failed to save removed pull requests', error)
    }
  }
}
