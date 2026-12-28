import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import type { WorkspaceProjectSummary } from '../../../../shared/workspaceProjects'
import { THIS_COMPUTER, type MemoryProject } from '../data/memoryProjects'
import type { StoreContents } from '../data/stores'
import type { ProjectMemory } from '../useMemoryData'
import { newestFirst, runDate, runStoreKey, succeededRuns, RUN_WRITE_SLACK_MS } from './memoryActivity'

export interface JournalSource {
  key: string
  project?: WorkspaceProjectSummary
  stores: readonly StoreContents[]
  runs: readonly DreamsRunState[]
}

export type JournalScope = 'all' | 'personal' | `project:${string}`

type Memories = ReadonlyMap<string, ProjectMemory>

const isPersonal = ({ store }: StoreContents): boolean => store.kind === 'personal'

export function projectScope(project: MemoryProject): JournalScope {
  return `project:${project.key}`
}

export function projectsInScope(projects: readonly MemoryProject[], scope: JournalScope): MemoryProject[] {
  return projects.filter((project) =>
    scope === 'all' || (scope === 'personal' ? project.readsPersonal : projectScope(project) === scope))
}

export function journalSources(projects: readonly MemoryProject[], memories: Memories, scope: JournalScope): JournalSource[] {
  const attached = new Set<string>()
  const isCounted = ({ computer, readsPersonal }: MemoryProject, { store }: StoreContents): boolean => {
    if (store.kind === 'personal') return readsPersonal
    if (store.kind !== 'attached') return true
    const id = `${computer}/${store.path}`
    if (attached.has(id)) return false
    attached.add(id)
    return true
  }
  return projectsInScope(projects, scope).flatMap((project) => {
    const { key, summary } = project
    const memory = memories.get(key)
    if (!memory) return []
    if (scope === 'all') {
      return [{ key, project: summary, stores: memory.stores.filter((contents) => isCounted(project, contents)), runs: memory.runs }]
    }
    const personal = scope === 'personal'
    return [{
      key,
      project: summary,
      stores: memory.stores.filter((contents) => isPersonal(contents) === personal),
      runs: personal ? [] : memory.runs
    }]
  })
}

/** Remote projects join as they load, so a slow machine does not hold back this one. */
export function isScopeLoading(projects: readonly MemoryProject[], memories: Memories, scope: JournalScope): boolean {
  const covered = projectsInScope(projects, scope)
  const awaited = covered.filter(({ foreground, computer }) => foreground || computer === THIS_COMPUTER)
  return covered.length === 0 || (awaited.length > 0 ? awaited : covered).some(({ key }) => !memories.has(key))
}

export function hasPersonalStore(projects: readonly MemoryProject[], memories: Memories): boolean {
  return projectsInScope(projects, 'personal').some(({ key }) => memories.get(key)?.stores.some(isPersonal))
}

/** Automation stores are never tidied, so a scope without a run does not count. */
export function hasUntidiedMemory({ stores, runs }: Pick<ProjectMemory, 'stores' | 'runs'>): boolean {
  const tidiedAt = new Map<string, number>()
  for (const run of succeededRuns(runs)) {
    const key = runStoreKey(run)
    if (!tidiedAt.has(key)) tidiedAt.set(key, runDate(run).getTime())
  }
  return stores.some(({ store, entries }) => {
    const last = tidiedAt.get(store.key)
    if (last == null) return store.kind === 'workspace' && entries.length > 0
    return entries.some((entry) => entry.modifiedAtMs > last + RUN_WRITE_SLACK_MS)
  })
}

export function latestFailure(sources: readonly JournalSource[]): { source: JournalSource; run: DreamsRunState } | undefined {
  return sources
    .flatMap((source) => {
      const run = newestFirst(source.runs)[0]
      return run?.status === 'failed' ? [{ source, run }] : []
    })
    .sort((a, b) => runDate(b.run).getTime() - runDate(a.run).getTime())[0]
}

export function tidiedCount(sources: readonly JournalSource[]): number {
  return sources.reduce((total, { runs }) => total + succeededRuns(runs).length, 0)
}

export function searchSources(
  sources: readonly JournalSource[],
  query: string,
  label: (project: WorkspaceProjectSummary) => string,
  matches: (entry: StoreContents['entries'][number]) => boolean
): JournalSource[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...sources]
  return sources.map((source) => {
    const named = source.project != null && label(source.project).toLowerCase().includes(needle)
    return {
      ...source,
      stores: source.stores.map((contents) => named && !isPersonal(contents)
        ? contents
        : { ...contents, entries: contents.entries.filter(matches) }),
      runs: named ? source.runs : source.runs.filter((run) => (run.summary ?? '').toLowerCase().includes(needle))
    }
  })
}
