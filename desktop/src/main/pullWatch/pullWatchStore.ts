import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { forgePullKey, type ForgeRefTarget } from '../../shared/forgeReferences'
import type { AutoFixProgress, AutoFixReach } from '../../shared/pullRequestAutoFix'
import type { ReportedFindings } from './pullFindings'

export interface PullWatchChat {
  threadId: string
  projectId: string
  projectName: string
  workspacePath: string
  checkoutPath?: string
  title: string
  remote?: boolean
}

export interface PullWatch {
  chat: PullWatchChat
  pull: ForgeRefTarget
  url: string
  reach: AutoFixReach
  startedAt: string
  progress: AutoFixProgress
  reported: ReportedFindings
  seenTurnId?: string
  event?: { id: string; sentAt: number; turnId?: string; queuedInputId?: string }
  waiting?: { reason: 'question' | 'turnFailed'; turnId: string; commit: string }
}

export class PullWatchStore {
  private readonly watches = new Map<string, PullWatch>()

  constructor(private readonly filePath: string | null) {
    if (!filePath) return
    try {
      const { watches } = JSON.parse(readFileSync(filePath, 'utf8')) as { watches: PullWatch[] }
      for (const watch of watches) {
        if (watch.chat && watch.pull && watch.reported) this.watches.set(forgePullKey(watch.pull), watch)
      }
    } catch {
      this.watches.clear()
    }
  }

  all(): readonly PullWatch[] {
    return [...this.watches.values()]
  }

  forPull(pull: ForgeRefTarget): PullWatch | undefined {
    return this.watches.get(forgePullKey(pull))
  }

  has(watch: PullWatch): boolean {
    return this.forPull(watch.pull) === watch
  }

  set(watch: PullWatch): void {
    this.watches.set(forgePullKey(watch.pull), watch)
    this.save()
  }

  remove(watches: PullWatch[]): void {
    for (const watch of watches) this.watches.delete(forgePullKey(watch.pull))
    this.save()
  }

  save(): void {
    if (!this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ watches: this.all() }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[pullWatches] failed to save watched pull requests', error)
    }
  }
}
