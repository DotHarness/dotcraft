import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { memoryName } from '../data/memoryFile'
import type { MemoryEntry, MemoryStore, StoreContents } from '../data/stores'
import { changedMemories, runStoreKey, startOfDay, succeededRuns, type ChangedMemory } from './memoryActivity'

/** Files a run wrote can carry a modified time slightly past the run's recorded end. */
const RUN_WRITE_SLACK_MS = 60_000

export type JournalItem =
  | { kind: 'memory'; at: number; store: MemoryStore; entry: MemoryEntry }
  | { kind: 'run'; at: number; run: DreamsRunState; memories: ChangedMemory[] }

export interface JournalDay {
  date: Date
  items: JournalItem[]
}

export interface JournalLetter {
  date: Date
  text: string
  names: string[]
  run?: DreamsRunState
}

const LETTER_MEMORIES = 3

/** Newest day first. A memory whose last change came from a listed run is left to that run's entry. */
export function buildJournal(stores: readonly StoreContents[], runs: readonly DreamsRunState[]): JournalDay[] {
  const items: JournalItem[] = []
  const written = new Map<string, Array<{ from: number; to: number }>>()
  for (const run of succeededRuns(runs)) {
    const memories = changedMemories(run)
    const from = Date.parse(run.startedAt ?? '')
    const at = Date.parse(run.endedAt ?? run.startedAt ?? '')
    if (memories.length === 0 || Number.isNaN(at)) continue
    items.push({ kind: 'run', at, run, memories })
    for (const { fileName } of memories) {
      const key = `${runStoreKey(run)}/${fileName}`
      written.set(key, [...(written.get(key) ?? []), { from, to: at + RUN_WRITE_SLACK_MS }])
    }
  }
  for (const { store, entries } of stores) {
    for (const entry of entries) {
      const at = entry.modifiedAtMs
      if (written.get(`${store.key}/${entry.fileName}`)?.some(({ from, to }) => at >= from && at <= to)) continue
      items.push({ kind: 'memory', at, store, entry })
    }
  }
  items.sort((a, b) => b.at - a.at)
  const days: JournalDay[] = []
  for (const item of items) {
    const date = startOfDay(new Date(item.at))
    const day = days.at(-1)
    if (day?.date.getTime() === date.getTime()) day.items.push(item)
    else days.push({ date, items: [item] })
  }
  return days
}

export function latestLetter(stores: readonly StoreContents[], runs: readonly DreamsRunState[]): JournalLetter | undefined {
  const day = buildJournal(stores.filter(({ store }) => store.writable), runs)[0]
  if (!day) return undefined
  const entries: MemoryEntry[] = []
  for (const item of day.items) {
    if (item.kind === 'run') {
      return {
        date: new Date(item.at),
        text: item.run.summary ?? '',
        names: item.memories.map(({ fileName }) => memoryName(fileName)),
        run: item.run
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
