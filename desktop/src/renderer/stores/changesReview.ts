import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { SourceControlReviewFile, SourceControlReviewSummaryResult } from '@dotcraft/sdk/contracts'
import type { WorkflowRunClient } from './workflowRunCache'

export const GIT_REVIEW_SOURCES = ['branch', 'uncommitted', 'unstaged', 'staged'] as const
export type GitReviewSource = typeof GIT_REVIEW_SOURCES[number]
export type ChangesSource = 'last-turn' | GitReviewSource

export type GitSourceRead =
  | { readonly state: 'loading' }
  | { readonly state: 'ok'; readonly summary: SourceControlReviewSummaryResult }
  | { readonly state: 'unavailable' }
  | { readonly state: 'error'; readonly message: string }

export type GitFolderReads = Readonly<Record<GitReviewSource, GitSourceRead>>

export interface GitReviewEntry {
  readonly root: string
  readonly repositoryRoot: string
  readonly file: SourceControlReviewFile
}

export interface GitSourceView {
  readonly state: 'loading' | 'ok' | 'error'
  readonly entries: readonly GitReviewEntry[]
  readonly additions: number
  readonly deletions: number
  readonly untrackedOmitted: number
  readonly baseRef: string | null
  readonly message: string | null
}

export interface ThreadGitReview {
  readonly git: boolean
  readonly sources: Readonly<Partial<Record<GitReviewSource, GitSourceView>>>
}

interface ChangesReviewState {
  readonly folders: ReadonlyMap<string, GitFolderReads>
  readonly chosen: ReadonlyMap<string, ChangesSource>
}

export interface ChangesReviewCache {
  readonly store: UseBoundStore<StoreApi<ChangesReviewState>>
  observe(threadId: string, roots: readonly string[]): () => void
  choose(threadId: string, source: ChangesSource): void
  retry(threadId: string): void
}

const LOADING: GitFolderReads = {
  branch: { state: 'loading' },
  uncommitted: { state: 'loading' },
  unstaged: { state: 'loading' },
  staged: { state: 'loading' }
}

const keyOf = (threadId: string, root: string): string => `${threadId}\u0000${root}`

interface Observer {
  readonly threadId: string
  readonly root: string
  readonly primary: boolean
  count: number
}

function createChangesReviewCache(client: WorkflowRunClient): ChangesReviewCache {
  let epoch = 0
  let subscribed = false
  let watchSequence = 0
  const observers = new Map<string, Observer>()
  const loads = new Map<string, Promise<void>>()
  const dirty = new Set<string>()
  const watches = new Map<string, string>()
  const watchKeys = new Map<string, string>()

  const store = create<ChangesReviewState>(() => ({ folders: new Map(), chosen: new Map() }))

  function setRead(key: string, source: GitReviewSource, read: GitSourceRead): void {
    store.setState(({ folders }) => {
      const next = new Map(folders)
      next.set(key, { ...(folders.get(key) ?? LOADING), [source]: read })
      return { folders: next }
    })
  }

  async function readSource(observer: Observer, key: string, source: GitReviewSource, started: number): Promise<void> {
    let read: GitSourceRead
    try {
      const summary = await client.request('sourceControl/review/summary', {
        threadId: observer.threadId,
        source,
        ...(observer.primary ? {} : { root: observer.root })
      })
      read = summary.status === 'ok' ? { state: 'ok', summary } : { state: 'unavailable' }
    } catch (error) {
      read = { state: 'error', message: error instanceof Error ? error.message : String(error) }
    }
    if (started === epoch) setRead(key, source, read)
  }

  function read(key: string): Promise<void> {
    const existing = loads.get(key)
    if (existing) {
      dirty.add(key)
      return existing
    }
    const started = epoch
    const work = async (): Promise<void> => {
      try {
        do {
          dirty.delete(key)
          const observer = observers.get(key)!
          await Promise.all(GIT_REVIEW_SOURCES.map((source) => readSource(observer, key, source, started)))
        } while (started === epoch && dirty.has(key) && observers.has(key))
      } finally {
        if (started === epoch) loads.delete(key)
      }
    }
    const pending = work()
    loads.set(key, pending)
    return pending
  }

  async function watch(key: string): Promise<void> {
    const observer = observers.get(key)!
    const started = epoch
    const watchId = `changes-review-${++watchSequence}`
    watches.set(key, watchId)
    watchKeys.set(watchId, key)
    const forget = (): void => {
      if (watches.get(key) === watchId) watches.delete(key)
      watchKeys.delete(watchId)
    }
    try {
      const result = await client.request('sourceControl/review/watch', {
        watchId,
        threadId: observer.threadId,
        ...(observer.primary ? {} : { root: observer.root })
      })
      if (started !== epoch) return
      if (result.status !== 'ok') forget()
      else if (watches.get(key) !== watchId) {
        void client.request('sourceControl/review/unwatch', { watchId }).catch(() => undefined)
      }
    } catch {
      if (started === epoch) forget()
    }
  }

  function unwatch(key: string): void {
    const watchId = watches.get(key)
    if (!watchId) return
    watches.delete(key)
    watchKeys.delete(watchId)
    void client.request('sourceControl/review/unwatch', { watchId }).catch(() => undefined)
  }

  function start(key: string): void {
    if (!store.getState().folders.has(key)) {
      store.setState(({ folders }) => ({ folders: new Map(folders).set(key, LOADING) }))
    }
    void read(key)
    void watch(key)
  }

  function ensureSubscriptions(): void {
    if (subscribed) return
    subscribed = true
    client.onNotification('sourceControl/review/changed', ({ watchId }) => {
      const key = watchKeys.get(watchId)
      if (key && observers.has(key)) void read(key)
    })
    client.onNotification('turn/completed', ({ turn }) => {
      for (const [key, observer] of observers) {
        if (observer.threadId === turn.threadId) void read(key)
      }
    })
    client.onConnectionChange((connected) => {
      epoch += 1
      loads.clear()
      dirty.clear()
      watches.clear()
      watchKeys.clear()
      store.setState({ folders: new Map() })
      if (connected) for (const key of observers.keys()) start(key)
    })
  }

  function observe(threadId: string, roots: readonly string[]): () => void {
    ensureSubscriptions()
    const keys = roots.map((root, index) => {
      const key = keyOf(threadId, root)
      const observer = observers.get(key)
      if (observer) observer.count += 1
      else {
        observers.set(key, { threadId, root, primary: index === 0, count: 1 })
        start(key)
      }
      return key
    })
    return () => {
      for (const key of keys) {
        const observer = observers.get(key)
        if (!observer) continue
        observer.count -= 1
        if (observer.count > 0) continue
        observers.delete(key)
        unwatch(key)
      }
    }
  }

  function choose(threadId: string, source: ChangesSource): void {
    store.setState(({ chosen }) => ({ chosen: new Map(chosen).set(threadId, source) }))
  }

  function retry(threadId: string): void {
    for (const [key, observer] of observers) {
      if (observer.threadId !== threadId) continue
      const reads = store.getState().folders.get(key)
      for (const source of GIT_REVIEW_SOURCES) {
        if (reads?.[source].state === 'error') setRead(key, source, { state: 'loading' })
      }
      void read(key)
    }
  }

  return { store, observe, choose, retry }
}

const caches = new WeakMap<WorkflowRunClient, ChangesReviewCache>()

export function changesReviewFor(client: WorkflowRunClient): ChangesReviewCache {
  let cache = caches.get(client)
  if (!cache) {
    cache = createChangesReviewCache(client)
    caches.set(client, cache)
  }
  return cache
}

export function threadGitReview(
  folders: ReadonlyMap<string, GitFolderReads>,
  threadId: string,
  roots: readonly string[]
): ThreadGitReview {
  const reads = roots.map((root) => ({ root, reads: folders.get(keyOf(threadId, root)) ?? LOADING }))
  const sources: Partial<Record<GitReviewSource, GitSourceView>> = {}
  for (const source of GIT_REVIEW_SOURCES) {
    const seen = new Set<string>()
    const entries: GitReviewEntry[] = []
    let offered = false
    let loading = false
    let message: string | null = null
    let additions = 0
    let deletions = 0
    let untrackedOmitted = 0
    let baseRef: string | null = null
    for (const folder of reads) {
      const read = folder.reads[source]
      if (read.state === 'unavailable') continue
      offered = true
      if (read.state === 'loading') loading = true
      else if (read.state === 'error') message ??= read.message
      else {
        const repositoryRoot = read.summary.repositoryRoot ?? folder.root
        if (seen.has(repositoryRoot)) continue
        seen.add(repositoryRoot)
        baseRef ??= read.summary.base?.ref ?? null
        untrackedOmitted += read.summary.untrackedOmitted ?? 0
        for (const file of read.summary.files ?? []) {
          entries.push({ root: folder.root, repositoryRoot, file })
          additions += file.additions
          deletions += file.deletions
        }
      }
    }
    if (!offered) continue
    sources[source] = {
      state: message != null ? 'error' : loading ? 'loading' : 'ok',
      entries,
      additions,
      deletions,
      untrackedOmitted,
      baseRef,
      message
    }
  }
  return { git: Object.keys(sources).length > 0, sources }
}

export function defaultChangesSource(review: ThreadGitReview): ChangesSource {
  for (const source of ['unstaged', 'branch'] as const) {
    const view = review.sources[source]
    if (view && (view.state !== 'ok' || view.entries.length > 0)) return source
  }
  return 'last-turn'
}

export function currentChangesSource(review: ThreadGitReview, chosen: ChangesSource | undefined): ChangesSource {
  if (chosen === 'last-turn' || (chosen && review.sources[chosen])) return chosen
  return defaultChangesSource(review)
}

export function reviewEntryPath(entry: GitReviewEntry): string {
  return `${entry.repositoryRoot.replace(/[\\/]+$/, '')}/${entry.file.path}`
}

export type ChangeTotalsByPath = ReadonlyMap<string, { readonly additions: number; readonly deletions: number }>

export interface ChangesEntry {
  readonly source: ChangesSource
  readonly changes: ChangeTotalsByPath | null
}

export function changesEntry(review: ThreadGitReview, source: ChangesSource, lastTurn: ChangeTotalsByPath | null): ChangesEntry {
  if (source === 'last-turn') return { source, changes: lastTurn }
  const view = review.sources[source]
  if (!view || view.state !== 'ok' || view.entries.length === 0) return { source, changes: null }
  return {
    source,
    changes: new Map(view.entries.map((entry) => [
      reviewEntryPath(entry),
      { additions: entry.file.additions, deletions: entry.file.deletions }
    ]))
  }
}

export function sameChangesEntry(a: ChangesEntry, b: ChangesEntry): boolean {
  if (a.source !== b.source) return false
  if (a.changes == null || b.changes == null) return a.changes === b.changes
  if (a.changes.size !== b.changes.size) return false
  for (const [path, totals] of a.changes) {
    const other = b.changes.get(path)
    if (!other || other.additions !== totals.additions || other.deletions !== totals.deletions) return false
  }
  return true
}
