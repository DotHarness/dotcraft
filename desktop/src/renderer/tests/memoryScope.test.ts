import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { describe, expect, it } from 'vitest'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { memoryProjects } from '../components/memory/data/memoryProjects'
import type { MemoryStore, StoreContents } from '../components/memory/data/stores'
import { hasUntidiedMemory, isScopeLoading, journalSources, searchSources } from '../components/memory/journal/journalScope'
import type { ProjectMemory } from '../components/memory/useMemoryData'

const CAPABILITIES = { memoryManagement: true, dreams: true }
const FOREGROUND = { scope: { projectKey: 'app', connectionKey: 'app', connectionId: 'app-1' }, capabilities: CAPABILITIES }

const project = (id: string, options: Partial<WorkspaceProjectSummary> = {}): WorkspaceProjectSummary => ({
  projectId: id, kind: 'local', path: `/work/${id}`, name: id, state: 'secondary', running: true, loaded: true,
  threadCount: 0, threads: [], pinned: false, connectionKey: id, connectionId: `${id}-1`, capabilities: CAPABILITIES, ...options
})
const foreground = project('app', { state: 'foreground', capabilities: undefined })
const laptop = (id: string): WorkspaceProjectSummary =>
  project(id, { kind: 'remote', remote: { source: 'device', hostId: 'laptop', remoteProjectId: id, serverName: 'Laptop' } })

const contents = (kind: MemoryStore['kind'], files: Record<string, number>, options: Partial<MemoryStore> = {}): StoreContents => {
  const key = options.key ?? kind
  return {
    store: { key, kind, scope: null, id: null, path: `/${kind}`, displayName: '', writable: true, ...options },
    entries: Object.entries(files).map(([fileName, modifiedAtMs]) => ({ storeKey: key, fileName, name: fileName, description: '', type: '', body: '', modifiedAtMs }))
  }
}
const loaded = (stores: StoreContents[], runs: DreamsRunState[] = []): ProjectMemory => ({ status: 'ready', stores, runs })
const run = (endedAt: number, status = 'succeeded', scope: string | null = null): DreamsRunState =>
  ({ id: `run-${endedAt}`, status, scope, startedAt: new Date(endedAt).toISOString(), endedAt: new Date(endedAt).toISOString() }) as unknown as DreamsRunState

describe('projects the memory journal covers', () => {
  it('reads each computer’s personal store once, through the foreground project on its own computer', () => {
    const projects = memoryProjects([project('docs'), foreground, laptop('billing'), laptop('api')], FOREGROUND)
    expect(projects.filter(({ readsPersonal }) => readsPersonal).map(({ key }) => key)).toEqual(['app', 'billing'])
  })

  it('leaves out projects that are not running or do not manage memory', () => {
    const projects = memoryProjects([
      foreground,
      project('stopped', { state: 'cold', connectionId: undefined, capabilities: undefined }),
      project('old', { capabilities: {} })
    ], FOREGROUND)
    expect(projects.map(({ key }) => key)).toEqual(['app'])
  })
})

describe('the scope of the memory journal', () => {
  const projects = memoryProjects([foreground, project('docs'), laptop('billing')], FOREGROUND)
  const memories = new Map([
    ['app', loaded([contents('personal', { 'me.md': 1 }), contents('workspace', { 'a.md': 1 }), contents('attached', { 'team.md': 1 })])],
    ['docs', loaded([contents('workspace', { 'b.md': 1 }), contents('attached', { 'team.md': 1 })])]
  ])
  const files = (scope: Parameters<typeof journalSources>[2]): string[] =>
    journalSources(projects, memories, scope).flatMap(({ key, stores }) => stores.flatMap(({ entries }) => entries.map(({ fileName }) => `${key}/${fileName}`)))

  it('counts a store attached to several projects once', () => {
    expect(files('all')).toEqual(['app/me.md', 'app/a.md', 'app/team.md', 'docs/b.md'])
  })

  it('separates one project from the personal store', () => {
    expect(files('project:app')).toEqual(['app/a.md', 'app/team.md'])
    expect(files('personal')).toEqual(['app/me.md'])
  })

  it('does not wait for a project on another computer', () => {
    expect(isScopeLoading(projects, memories, 'all')).toBe(false)
    expect(isScopeLoading(projects, new Map([['docs', loaded([])]]), 'all')).toBe(true)
    expect(isScopeLoading(projects, memories, 'project:billing')).toBe(true)
  })

  it('finds everything a project owns by the project’s name, but not the personal store read through it', () => {
    const found = searchSources(journalSources(projects, memories, 'all'), 'app', ({ name }) => name, () => false)
    expect(found.flatMap(({ stores }) => stores.flatMap(({ entries }) => entries.map(({ fileName }) => fileName)))).toEqual(['a.md', 'team.md'])
  })
})

describe('memory that has something new to tidy', () => {
  const HOUR = 60 * 60 * 1000

  it('compares each store with its own last successful run', () => {
    const agent = contents('scope', { 'b.md': 3 * HOUR }, { key: 'scope:bot', scope: 'bot' })
    expect(hasUntidiedMemory({ stores: [contents('workspace', { 'a.md': HOUR })], runs: [run(2 * HOUR)] })).toBe(false)
    expect(hasUntidiedMemory({ stores: [contents('workspace', { 'a.md': HOUR }), agent], runs: [run(2 * HOUR), run(2 * HOUR, 'succeeded', 'bot')] })).toBe(true)
  })

  it('does not treat a failed run as tidied', () => {
    expect(hasUntidiedMemory({ stores: [contents('workspace', { 'a.md': HOUR })], runs: [run(2 * HOUR, 'failed')] })).toBe(true)
  })

  it('leaves out a project without workspace memory', () => {
    expect(hasUntidiedMemory({ stores: [contents('workspace', {}), contents('personal', { 'me.md': HOUR })], runs: [] })).toBe(false)
  })
})
