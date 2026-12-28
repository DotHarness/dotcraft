import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BrowserVisit } from '../shared/viewer/browserFeedback'

const MAX_VISITS = 5_000
const SAVE_DELAY_MS = 1_000

function visitedAddress(raw: string): URL | null {
  if (!URL.canParse(raw)) return null
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  url.username = ''
  url.password = ''
  return url
}

function readVisits(path: string): BrowserVisit[] {
  if (!existsSync(path)) return []
  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(stored)) return []
    return stored.filter((value): value is BrowserVisit =>
      value != null && typeof value.id === 'string' && typeof value.url === 'string' && URL.canParse(value.url) &&
      typeof value.title === 'string' && typeof value.visitedAt === 'number' && typeof value.agent === 'boolean')
  } catch {
    console.warn('Browser history could not be read.')
    return []
  }
}

export class BrowserHistory {
  private visits: BrowserVisit[]
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly path: string, private readonly now: () => number = Date.now) {
    this.visits = readVisits(path)
  }

  list(): BrowserVisit[] { return this.visits }

  record(address: string, title: string, agent: boolean): string | undefined {
    const url = visitedAddress(address)
    if (!url) return undefined
    const visit: BrowserVisit = { id: randomUUID(), url: url.href, title, visitedAt: this.now(), agent }
    this.visits = [visit, ...this.visits.slice(0, MAX_VISITS - 1)]
    this.scheduleSave()
    return visit.id
  }

  update(id: string, changes: { url?: string; title?: string }): void {
    const visit = this.visits.find(candidate => candidate.id === id)
    if (!visit) return
    if (changes.title !== undefined) visit.title = changes.title
    const url = changes.url === undefined ? null : visitedAddress(changes.url)
    if (url) visit.url = url.href
    this.scheduleSave()
  }

  suggest(query: string, limit: number): BrowserVisit[] {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const pages = new Map<string, { visit: BrowserVisit; count: number; hostMatch: boolean }>()
    for (const visit of this.visits) {
      const known = pages.get(visit.url)
      if (known) {
        known.count += 1
        continue
      }
      const text = `${visit.title} ${visit.url}`.toLowerCase()
      if (!words.every(word => text.includes(word))) continue
      const host = new URL(visit.url).host.replace(/^www\./, '')
      pages.set(visit.url, { visit, count: 1, hostMatch: words.length > 0 && host.startsWith(words[0]) })
    }
    const matches = [...pages.values()]
    if (words.length > 0) matches.sort((a, b) => Number(b.hostMatch) - Number(a.hostMatch) || b.count - a.count)
    return matches.slice(0, limit).map(({ visit }) => visit)
  }

  remove(target?: { id: string } | { url: string }): void {
    this.visits = this.visits.filter(visit =>
      target !== undefined && ('id' in target ? visit.id !== target.id : visit.url !== target.url))
    this.save()
  }

  save(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(this.visits), 'utf8')
    renameSync(temporary, this.path)
  }

  private scheduleSave(): void {
    this.saveTimer ??= setTimeout(() => this.save(), SAVE_DELAY_MS)
  }
}
