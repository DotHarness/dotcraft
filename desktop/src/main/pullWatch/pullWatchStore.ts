import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ForgeRefTarget } from '../../shared/forgeReferences'
import type { AutoFixProgress, AutoFixReach } from '../../shared/pullRequestAutoFix'
import type { ReportedFindings } from './pullFindings'

export interface PullWatchChat {
  threadId: string
  projectId: string
  projectName: string
  workspacePath: string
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
  paused?: 'signedOut' | 'noPush'
}

export class PullWatchStore {
  private watches: PullWatch[] = []

  constructor(private readonly filePath: string | null) {
    if (!filePath) return
    try {
      const { watches } = JSON.parse(readFileSync(filePath, 'utf8')) as { watches: PullWatch[] }
      this.watches = watches.filter(watch => watch.chat && watch.pull && watch.reported)
    } catch {
      this.watches = []
    }
  }

  all(): readonly PullWatch[] {
    return this.watches
  }

  has(watch: PullWatch): boolean {
    return this.watches.includes(watch)
  }

  add(watch: PullWatch): void {
    this.watches = [...this.watches, watch]
    this.save()
  }

  remove(watch: PullWatch): void {
    this.watches = this.watches.filter(candidate => candidate !== watch)
    this.save()
  }

  save(): void {
    if (!this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ watches: this.watches }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[pullWatches] failed to save watched pull requests', error)
    }
  }
}
