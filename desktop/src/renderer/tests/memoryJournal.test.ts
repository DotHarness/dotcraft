import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { describe, expect, it } from 'vitest'
import type { StoreContents } from '../components/memory/data/stores'
import { buildJournal, latestLetter } from '../components/memory/journal/journalDays'
import type { JournalSource } from '../components/memory/journal/journalScope'

const at = (day: number, hour: number): Date => new Date(2026, 11, day, hour)

const store = (files: Record<string, Date>): StoreContents => ({
  store: { key: 'workspace', kind: 'workspace', scope: null, id: null, path: '', displayName: '', writable: true },
  entries: Object.entries(files).map(([fileName, modified]) => ({
    storeKey: 'workspace', fileName, name: fileName, description: '', type: '', body: '', modifiedAtMs: modified.getTime()
  }))
})

const run = (from: Date, to: Date, updated: string[]): DreamsRunState =>
  ({ id: 'run', status: 'succeeded', startedAt: from.toISOString(), endedAt: to.toISOString(), changes: { added: [], updated, deleted: [] } }) as unknown as DreamsRunState

const source = (stores: StoreContents[], runs: DreamsRunState[], key = 'app'): JournalSource => ({ key, stores, runs })

const outline = (days: ReturnType<typeof buildJournal>): Array<[number, string[]]> =>
  days.map(({ date, items }) => [date.getDate(), items.map((item) => item.kind === 'run' ? 'run' : item.entry.fileName)])

describe('the memory journal', () => {
  it('groups memories and runs by local day, newest first', () => {
    const days = buildJournal([source([store({ 'a.md': at(20, 9), 'b.md': at(22, 23), 'c.md': at(22, 1) })], [run(at(22, 8), at(22, 9), ['gone.md'])])])
    expect(outline(days)).toEqual([[22, ['b.md', 'run', 'c.md']], [20, ['a.md']]])
  })

  it('folds a memory into the run that last wrote it, but not one edited since', () => {
    const days = buildJournal([source([store({ 'a.md': at(22, 9), 'b.md': at(22, 12) })], [run(at(22, 8), at(22, 9), ['a.md', 'b.md'])])])
    expect(outline(days)).toEqual([[22, ['b.md', 'run']]])
  })

  it('leaves out runs that changed no memory', () => {
    expect(buildJournal([source([], [run(at(22, 8), at(22, 9), [])])])).toEqual([])
  })

  it('opens with the tidying of the newest day, even when a memory changed after it', () => {
    const letter = latestLetter([source([store({ 'a.md': at(22, 9), 'b.md': at(22, 12) })], [run(at(22, 8), at(22, 9), ['a.md'])])])
    expect(letter).toMatchObject({ run: { id: 'run' }, names: ['a'] })
  })

  it('opens with the memories of a newer day that has not been tidied', () => {
    const letter = latestLetter([source([store({ 'a.md': at(21, 9), 'b.md': at(22, 12), 'c.md': at(22, 13) })], [run(at(21, 8), at(21, 9), ['a.md'])])])
    expect(letter?.run).toBeUndefined()
    expect(letter?.date).toEqual(at(22, 0))
    expect(letter?.names).toEqual(['c.md', 'b.md'])
  })

  it('does not open with memories from a read-only store', () => {
    const contents = store({ 'a.md': at(22, 9) })
    expect(latestLetter([source([{ ...contents, store: { ...contents.store, writable: false } }], [])])).toBeUndefined()
  })

  it('folds a memory only into a run of its own project', () => {
    const tidied = source([store({ 'a.md': at(22, 9) })], [run(at(22, 8), at(22, 9), ['a.md'])], 'app')
    const other = source([store({ 'a.md': at(22, 9) })], [], 'docs')
    const [day] = buildJournal([tidied, other])
    expect(day?.items.map((item) => [item.source.key, item.kind])).toEqual([['app', 'run'], ['docs', 'memory']])
  })
})
