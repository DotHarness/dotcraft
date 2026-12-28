import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BrowserVisit, BrowserVisitedPage, BrowserVisitLog } from '../shared/viewer/browserFeedback'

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

function readLog(path: string): BrowserVisitLog {
  const empty: BrowserVisitLog = { visits: [], icons: {} }
  if (!existsSync(path)) return empty
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8')) as { visits?: unknown; icons?: unknown } | null
    if (!Array.isArray(stored?.visits)) return empty
    const visits = stored.visits.filter((value): value is BrowserVisit =>
      value != null && typeof value.id === 'string' && typeof value.url === 'string' && URL.canParse(value.url) &&
      typeof value.title === 'string' && typeof value.visitedAt === 'number' && typeof value.agent === 'boolean')
    const icons = Object.entries(stored.icons ?? {}).filter(([, icon]) => typeof icon === 'string')
    return { visits, icons: Object.fromEntries(icons) }
  } catch {
    console.warn('Browser history could not be read.')
    return empty
  }
}

export class BrowserHistory {
  private visits: BrowserVisit[]
  private icons: Record<string, string>
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly path: string, private readonly now: () => number = Date.now) {
    const { visits, icons } = readLog(path)
    this.visits = visits
    this.icons = icons
  }

  log(): BrowserVisitLog { return { visits: this.visits, icons: this.icons } }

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

  setIcon(origin: string, faviconDataUrl: string): void {
    if (this.icons[origin] === faviconDataUrl || !this.visits.some(visit => new URL(visit.url).origin === origin)) return
    this.icons = { ...this.icons, [origin]: faviconDataUrl }
    this.scheduleSave()
  }

  suggest(query: string, limit: number): BrowserVisitedPage[] {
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
    return matches.slice(0, limit).map(({ visit }) => ({ ...visit, faviconDataUrl: this.icons[new URL(visit.url).origin] }))
  }

  remove(target?: { id: string } | { url: string }): void {
    this.visits = this.visits.filter(visit =>
      target !== undefined && ('id' in target ? visit.id !== target.id : visit.url !== target.url))
    this.save()
  }

  save(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const visited = new Set(this.visits.map(visit => new URL(visit.url).origin))
    this.icons = Object.fromEntries(Object.entries(this.icons).filter(([origin]) => visited.has(origin)))
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(this.log()), 'utf8')
    renameSync(temporary, this.path)
  }

  private scheduleSave(): void {
    this.saveTimer ??= setTimeout(() => this.save(), SAVE_DELAY_MS)
  }
}
