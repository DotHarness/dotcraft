import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { describe, expect, it } from 'vitest'
import type { StoreContents } from '../components/memory/data/stores'
import { buildJournal } from '../components/memory/journal/journalDays'

const at = (day: number, hour: number): Date => new Date(2026, 11, day, hour)

const store = (files: Record<string, Date>): StoreContents => ({
  store: { key: 'workspace', kind: 'workspace', scope: null, id: null, path: '', displayName: '', writable: true },
  entries: Object.entries(files).map(([fileName, modified]) => ({
    storeKey: 'workspace', fileName, name: fileName, description: '', type: '', body: '', modifiedAtMs: modified.getTime()
  }))
})

const run = (from: Date, to: Date, updated: string[]): DreamsRunState =>
  ({ id: 'run', status: 'succeeded', startedAt: from.toISOString(), endedAt: to.toISOString(), changes: { added: [], updated, deleted: [] } }) as unknown as DreamsRunState

const outline = (days: ReturnType<typeof buildJournal>): Array<[number, string[]]> =>
  days.map(({ date, items }) => [date.getDate(), items.map((item) => item.kind === 'run' ? 'run' : item.entry.fileName)])

describe('the memory journal', () => {
  it('groups memories and runs by local day, newest first', () => {
    const days = buildJournal([store({ 'a.md': at(20, 9), 'b.md': at(22, 23), 'c.md': at(22, 1) })], [run(at(22, 8), at(22, 9), ['gone.md'])])
    expect(outline(days)).toEqual([[22, ['b.md', 'run', 'c.md']], [20, ['a.md']]])
  })

  it('folds a memory into the run that last wrote it, but not one edited since', () => {
    const days = buildJournal([store({ 'a.md': at(22, 9), 'b.md': at(22, 12) })], [run(at(22, 8), at(22, 9), ['a.md', 'b.md'])])
    expect(outline(days)).toEqual([[22, ['b.md', 'run']]])
  })

  it('leaves out runs that changed no memory', () => {
    expect(buildJournal([], [run(at(22, 8), at(22, 9), [])])).toEqual([])
  })
})
