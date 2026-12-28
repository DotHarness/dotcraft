import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { memoryName } from '../data/memoryFile'
import type { MemoryEntry, MemoryStore } from '../data/stores'
import type { JournalSource } from './journalScope'
import { changedMemories, RUN_WRITE_SLACK_MS, runStoreKey, startOfDay, succeededRuns, type ChangedMemory } from './memoryActivity'

export type JournalItem =
  | { kind: 'memory'; at: number; source: JournalSource; store: MemoryStore; entry: MemoryEntry }
  | { kind: 'run'; at: number; source: JournalSource; run: DreamsRunState; memories: ChangedMemory[] }

export interface JournalDay {
  date: Date
  items: JournalItem[]
}

export interface JournalLetter {
  date: Date
  text: string
  names: string[]
  run?: DreamsRunState
  source?: JournalSource
}

const LETTER_MEMORIES = 3

/** A memory whose last change came from a listed run is left to that run's entry. */
function sourceItems(source: JournalSource): JournalItem[] {
  const { stores, runs } = source
  const items: JournalItem[] = []
  const written = new Map<string, Array<{ from: number; to: number }>>()
  for (const run of succeededRuns(runs)) {
    const memories = changedMemories(run)
    const from = Date.parse(run.startedAt ?? '')
    const at = Date.parse(run.endedAt ?? run.startedAt ?? '')
    if (memories.length === 0 || Number.isNaN(at)) continue
    items.push({ kind: 'run', at, source, run, memories })
    for (const { fileName } of memories) {
      const key = `${runStoreKey(run)}/${fileName}`
      written.set(key, [...(written.get(key) ?? []), { from, to: at + RUN_WRITE_SLACK_MS }])
    }
  }
  for (const { store, entries } of stores) {
    for (const entry of entries) {
      const at = entry.modifiedAtMs
      if (written.get(`${store.key}/${entry.fileName}`)?.some(({ from, to }) => at >= from && at <= to)) continue
      items.push({ kind: 'memory', at, source, store, entry })
    }
  }
  return items
}

export function buildJournal(sources: readonly JournalSource[]): JournalDay[] {
  const items = sources.flatMap(sourceItems).sort((a, b) => b.at - a.at)
  const days: JournalDay[] = []
  for (const item of items) {
    const date = startOfDay(new Date(item.at))
    const day = days.at(-1)
    if (day?.date.getTime() === date.getTime()) day.items.push(item)
    else days.push({ date, items: [item] })
  }
  return days
}

export function latestLetter(sources: readonly JournalSource[]): JournalLetter | undefined {
  const writable = sources.map((source) => ({ ...source, stores: source.stores.filter(({ store }) => store.writable) }))
  const day = buildJournal(writable)[0]
  if (!day) return undefined
  const entries: MemoryEntry[] = []
  for (const item of day.items) {
    if (item.kind === 'run') {
      return {
        date: new Date(item.at),
        text: item.run.summary ?? '',
        names: item.memories.map(({ fileName }) => memoryName(fileName)),
        run: item.run,
        source: item.source
      }
    }
    entries.push(item.entry)
  }
  return {
    date: day.date,
    text: joinSentences(entries.slice(0, LETTER_MEMORIES).map((entry) => entry.description || entry.name)),
    names: entries.map((entry) => entry.name)
  }
}

function joinSentences(texts: readonly string[]): string {
  return texts.reduce((joined, text) => {
    const stop = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? '。' : '.'
    const sentence = /[.!?…。！？]$/.test(text) ? text : text + stop
    return joined + (joined && !/[。！？]$/.test(joined) ? ' ' : '') + sentence
  }, '')
}
