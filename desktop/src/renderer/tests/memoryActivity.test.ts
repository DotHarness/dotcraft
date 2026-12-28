import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { describe, expect, it } from 'vitest'
import type { StoreContents } from '../components/memory/data/stores'
import { changedSince, memoryActivity } from '../components/memory/journal/memoryActivity'

const NOW = new Date(2026, 11, 22, 15)
const at = (day: number, hour = 12): Date => new Date(2026, 11, day, hour)

function contents(writable: boolean, files: Record<string, Date>): StoreContents {
  const key = writable ? 'workspace' : 'attached:team'
  return {
    store: { key, kind: writable ? 'workspace' : 'attached', scope: null, id: null, path: '', displayName: '', writable },
    entries: Object.entries(files).map(([fileName, modified]) => ({
      storeKey: key, fileName, name: fileName, description: '', type: '', body: '', modifiedAtMs: modified.getTime()
    }))
  }
}

const run = (status: string, day: number, updated: string[]): DreamsRunState =>
  ({ id: `run-${day}`, status, startedAt: at(day).toISOString(), endedAt: at(day).toISOString(), changes: { added: [], updated, deleted: [] } }) as unknown as DreamsRunState

const countOn = (days: ReturnType<typeof memoryActivity>, day: number): number | undefined =>
  days.find((entry) => entry.date.getMonth() === 11 && entry.date.getDate() === day)?.count

describe('memory activity', () => {
  it('counts a memory once a day when an edit and a run both touch it', () => {
    const days = memoryActivity([{ key: 'app', stores: [contents(true, { 'a.md': at(20), 'b.md': at(20) })], runs: [run('succeeded', 20, ['a.md']), run('succeeded', 18, ['a.md'])] }], NOW)
    expect(countOn(days, 20)).toBe(2)
    expect(countOn(days, 18)).toBe(1)
  })

  it('leaves out read-only stores and runs that did not succeed', () => {
    const days = memoryActivity([{ key: 'app', stores: [contents(false, { 'a.md': at(20) })], runs: [run('failed', 20, ['b.md'])] }], NOW)
    expect(countOn(days, 20)).toBe(0)
  })

  it('counts recent changes in writable stores only', () => {
    const stores = [contents(true, { 'a.md': at(21), 'b.md': at(2) }), contents(false, { 'c.md': at(21) })]
    expect(changedSince([{ key: 'app', stores, runs: [] }], at(15).getTime())).toBe(1)
  })
})
