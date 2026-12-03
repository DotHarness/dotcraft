import type { DreamsRunState } from '@dotcraft/sdk/contracts'

export function orderRuns(runs: readonly DreamsRunState[]): DreamsRunState[] {
  return [...runs].sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
}

export function changeCount(run: DreamsRunState): number {
  const changes = run.changes
  return (changes?.added?.length ?? 0) + (changes?.updated?.length ?? 0) + (changes?.deleted?.length ?? 0)
}

export type RunStatusFilter = 'all' | 'applied' | 'failed'

export function matchesRunStatus(run: DreamsRunState, filter: RunStatusFilter): boolean {
  switch (filter) {
    case 'all': return true
    case 'applied': return run.status === 'succeeded'
    case 'failed': return run.status === 'failed'
  }
}

export function matchesRunSearch(run: DreamsRunState, storeName: string, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [storeName, run.summary, run.message].some((text) => text?.toLowerCase().includes(needle))
}
