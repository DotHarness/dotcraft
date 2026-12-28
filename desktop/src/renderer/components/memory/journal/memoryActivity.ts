import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import type { JournalSource } from './journalScope'

export const ACTIVITY_WEEKS = 18
/** Files a run wrote can carry a modified time slightly past the run's recorded end. */
export const RUN_WRITE_SLACK_MS = 60_000
const DAYS_PER_WEEK = 7

export interface ActivityDay {
  date: Date
  count: number
}

export interface ChangedMemory {
  fileName: string
  change: 'added' | 'updated' | 'deleted'
}

export function startOfDay(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset)
}

export function runStoreKey(run: DreamsRunState): string {
  return run.scope ? `scope:${run.scope}` : 'workspace'
}

export function runDate(run: DreamsRunState): Date {
  return new Date(run.endedAt ?? run.startedAt ?? '')
}

export function changedMemories(run: DreamsRunState): ChangedMemory[] {
  const of = (change: ChangedMemory['change']): ChangedMemory[] => (run.changes?.[change] ?? []).map((fileName) => ({ fileName, change }))
  return [...of('added'), ...of('updated'), ...of('deleted')]
}

export function newestFirst(runs: readonly DreamsRunState[]): DreamsRunState[] {
  return [...runs].sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
}

export function succeededRuns(runs: readonly DreamsRunState[]): DreamsRunState[] {
  return newestFirst(runs).filter((run) => run.status === 'succeeded')
}

/** Whole weeks starting on Sunday, ending with today. */
export function memoryActivity(sources: readonly JournalSource[], now: Date): ActivityDay[] {
  const touched = new Map<number, Set<string>>()
  const touch = (when: Date, memory: string): void => {
    if (Number.isNaN(when.getTime())) return
    const day = startOfDay(when).getTime()
    const memories = touched.get(day) ?? new Set<string>()
    touched.set(day, memories.add(memory))
  }
  for (const { key, stores, runs } of sources) {
    for (const { store, entries } of stores) {
      if (!store.writable) continue
      for (const entry of entries) if (entry.modifiedAtMs) touch(new Date(entry.modifiedAtMs), `${key}/${store.key}/${entry.fileName}`)
    }
    for (const run of succeededRuns(runs)) {
      const when = runDate(run)
      for (const { fileName } of changedMemories(run)) touch(when, `${key}/${runStoreKey(run)}/${fileName}`)
    }
  }
  const length = (ACTIVITY_WEEKS - 1) * DAYS_PER_WEEK + now.getDay() + 1
  return Array.from({ length }, (_, index) => {
    const date = startOfDay(now, index - length + 1)
    return { date, count: touched.get(date.getTime())?.size ?? 0 }
  })
}

export function changedSince(sources: readonly JournalSource[], sinceMs: number): number {
  return sources.flatMap(({ stores }) => stores).filter(({ store }) => store.writable)
    .reduce((total, { entries }) => total + entries.filter((entry) => entry.modifiedAtMs >= sinceMs).length, 0)
}
