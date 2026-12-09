import { describe, expect, it, vi } from 'vitest'
import type { SourceControlReviewSummaryResult } from '@dotcraft/sdk/contracts'
import {
  changesEntry,
  changesReviewFor,
  currentChangesSource,
  threadGitReview,
  type GitFolderReads,
  type GitReviewSource,
  type GitSourceRead
} from '../stores/changesReview'
import { useThreadStore } from '../stores/threadStore'
import type { WorkflowRunClient } from '../stores/workflowRunCache'
import type { Thread } from '../types/thread'
import { threadReviewRoots } from '../utils/threadRoots'

const ROOT = '/repo'

function ok(files: Array<[string, number, number]>, repositoryRoot = ROOT): GitSourceRead {
  return {
    state: 'ok',
    summary: {
      status: 'ok',
      repositoryRoot,
      files: files.map(([path, additions, deletions]) => ({
        path, previousPath: null, kind: 'modified', additions, deletions, binary: false
      }))
    }
  }
}

const UNAVAILABLE: GitSourceRead = { state: 'unavailable' }

function folder(reads: Partial<Record<GitReviewSource, GitSourceRead>>): GitFolderReads {
  return { branch: ok([]), uncommitted: ok([]), unstaged: ok([]), staged: ok([]), ...reads }
}

function review(reads: GitFolderReads, roots = [ROOT], perRoot?: Record<string, GitFolderReads>) {
  const folders = new Map(roots.map((root) => [`t1\u0000${root}`, perRoot?.[root] ?? reads]))
  return threadGitReview(folders, 't1', roots)
}

describe('default source', () => {
  it('prefers Unstaged, then Branch, then Last turn', () => {
    expect(currentChangesSource(review(folder({ unstaged: ok([['a.ts', 2, 1]]), branch: ok([['b.ts', 5, 0]]) })), undefined))
      .toBe('unstaged')
    expect(currentChangesSource(review(folder({ branch: ok([['b.ts', 5, 0]]), staged: ok([['c.ts', 1, 0]]) })), undefined))
      .toBe('branch')
    expect(currentChangesSource(review(folder({ staged: ok([['c.ts', 1, 0]]) })), undefined)).toBe('last-turn')
  })

  it('waits on a loading Unstaged instead of showing another source', () => {
    const current = review(folder({ unstaged: { state: 'loading' }, branch: ok([['b.ts', 5, 0]]) }))
    expect(currentChangesSource(current, undefined)).toBe('unstaged')
    expect(changesEntry(current, 'unstaged', null)).toEqual({ source: 'unstaged', changes: null })
  })

  it('skips Branch when no base resolves', () => {
    const current = review(folder({ branch: UNAVAILABLE }))
    expect(current.sources.branch).toBeUndefined()
    expect(currentChangesSource(current, undefined)).toBe('last-turn')
  })
})

describe('chosen source', () => {
  it('holds the user choice over the default', () => {
    const current = review(folder({ unstaged: ok([['a.ts', 2, 1]]) }))
    expect(currentChangesSource(current, 'staged')).toBe('staged')
    expect(currentChangesSource(current, 'last-turn')).toBe('last-turn')
  })

  it('falls back to the default when the chosen source is not offered', () => {
    const current = review(folder({ branch: UNAVAILABLE, unstaged: ok([['a.ts', 2, 1]]) }))
    expect(currentChangesSource(current, 'branch')).toBe('unstaged')
  })
})

describe('thread review', () => {
  it('offers Last turn only outside Git', () => {
    const current = review(folder({ branch: UNAVAILABLE, uncommitted: UNAVAILABLE, unstaged: UNAVAILABLE, staged: UNAVAILABLE }))
    expect(current.git).toBe(false)
    expect(currentChangesSource(current, 'unstaged')).toBe('last-turn')
  })

  it('reviews folders of one repository once', () => {
    const shared = folder({ unstaged: ok([['a.ts', 2, 1]]) })
    const current = review(shared, [ROOT, `${ROOT}/docs`])
    expect(current.sources.unstaged?.entries).toHaveLength(1)
    expect(current.sources.unstaged?.additions).toBe(2)
  })

  it('reports a failed read instead of falling back', () => {
    const current = review(folder({ unstaged: { state: 'error', message: 'Timeout' } }))
    expect(current.sources.unstaged?.state).toBe('error')
    expect(currentChangesSource(current, undefined)).toBe('unstaged')
    expect(changesEntry(current, 'unstaged', null)).toEqual({ source: 'unstaged', changes: null })
  })

  it('gives the entry the same totals as the panel, keyed by absolute path', () => {
    const current = review(folder({}), ['/one', '/two'], {
      '/one': folder({ unstaged: ok([['a.ts', 2, 1]], '/one') }),
      '/two': folder({ unstaged: ok([['b.ts', 3, 0]], '/two') })
    })
    const view = current.sources.unstaged!
    const entry = changesEntry(current, 'unstaged', null)
    expect(entry.source === 'unstaged' && [...entry.changes!]).toEqual([
      ['/one/a.ts', { additions: 2, deletions: 1 }],
      ['/two/b.ts', { additions: 3, deletions: 0 }]
    ])
    expect({ additions: view.additions, deletions: view.deletions }).toEqual({ additions: 5, deletions: 1 })
  })
})

function fakeClient() {
  const notifications = new Map<string, (params: unknown) => void>()
  let connection: ((connected: boolean) => void) | null = null
  const summary: SourceControlReviewSummaryResult = { status: 'ok', repositoryRoot: ROOT, files: [] }
  const request = vi.fn(async (method: string) => {
    if (method === 'sourceControl/review/summary') return summary
    if (method === 'sourceControl/review/watch') return { status: 'ok', repositoryRoot: ROOT }
    return {}
  })
  const client = {
    connectionKey: () => 'k',
    onConnectionChange: (listener: (connected: boolean) => void) => { connection = listener; return () => undefined },
    request,
    onNotification: (method: string, listener: (params: unknown) => void) => {
      notifications.set(method, listener)
      return () => undefined
    }
  } as unknown as WorkflowRunClient
  const calls = (method: string) => request.mock.calls.filter(([name]) => name === method)
  return {
    client,
    request,
    calls,
    notify: (method: string, params: unknown) => notifications.get(method)?.(params),
    reconnect: () => connection?.(true)
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('watch lifecycle', () => {
  it('reads every source, watches while observed, and unwatches on release', async () => {
    const fake = fakeClient()
    const cache = changesReviewFor(fake.client)
    const release = cache.observe('t1', [ROOT])
    await settle()
    expect(fake.calls('sourceControl/review/summary').map(([, params]) => (params as { source: string }).source).sort())
      .toEqual(['branch', 'staged', 'uncommitted', 'unstaged'])
    const [[, watchParams]] = fake.calls('sourceControl/review/watch') as Array<[string, { watchId: string; root?: string }]>
    expect(watchParams.root).toBeUndefined()

    fake.notify('sourceControl/review/changed', { watchId: watchParams.watchId })
    await settle()
    expect(fake.calls('sourceControl/review/summary')).toHaveLength(8)

    fake.notify('turn/completed', { turn: { id: 'turn-2', threadId: 't1' } })
    await settle()
    expect(fake.calls('sourceControl/review/summary')).toHaveLength(12)

    release()
    expect(fake.calls('sourceControl/review/unwatch')).toEqual([['sourceControl/review/unwatch', { watchId: watchParams.watchId }]])
    fake.notify('sourceControl/review/changed', { watchId: watchParams.watchId })
    await settle()
    expect(fake.calls('sourceControl/review/summary')).toHaveLength(12)
  })

  it('unwatches a watch that registers after its view left', async () => {
    const fake = fakeClient()
    let resolveWatch: (value: unknown) => void = () => undefined
    fake.request.mockImplementation(async (method: string) => {
      if (method === 'sourceControl/review/watch') return new Promise((resolve) => { resolveWatch = resolve })
      if (method === 'sourceControl/review/summary') return { status: 'ok', repositoryRoot: ROOT, files: [] }
      return {}
    })
    const cache = changesReviewFor(fake.client)
    const release = cache.observe('t1', [ROOT])
    await settle()
    const [[, { watchId }]] = fake.calls('sourceControl/review/watch') as Array<[string, { watchId: string }]>

    release()
    resolveWatch({ status: 'ok', repositoryRoot: ROOT })
    await settle()

    expect(fake.calls('sourceControl/review/unwatch').filter(([, params]) => (params as { watchId: string }).watchId === watchId))
      .toHaveLength(2)
  })

  it('keeps one watch while two views show the folder', async () => {
    const fake = fakeClient()
    const cache = changesReviewFor(fake.client)
    const first = cache.observe('t1', [ROOT])
    const second = cache.observe('t1', [ROOT])
    await settle()
    expect(fake.calls('sourceControl/review/watch')).toHaveLength(1)
    first()
    expect(fake.calls('sourceControl/review/unwatch')).toHaveLength(0)
    second()
    expect(fake.calls('sourceControl/review/unwatch')).toHaveLength(1)
  })

  it('watches again after reconnecting', async () => {
    const fake = fakeClient()
    const cache = changesReviewFor(fake.client)
    cache.observe('t1', [ROOT, '/other'])
    await settle()
    fake.reconnect()
    await settle()
    const watches = fake.calls('sourceControl/review/watch') as Array<[string, { root?: string }]>
    expect(watches.map(([, params]) => params.root)).toEqual([undefined, '/other', undefined, '/other'])
  })
})

describe('review roots', () => {
  it('reviews only the folders the thread already owns', () => {
    useThreadStore.setState({ activeThread: { id: 't1', runtimeWorkspaceRoots: ['/repo', '/docs'] } as unknown as Thread })
    expect(threadReviewRoots('t1', ['/repo', '/docs', '/added'])).toEqual(['/repo', '/docs'])
  })

  it('includes server-owned runtime roots absent from Desktop viewer roots with effective path first', () => {
    useThreadStore.setState({
      activeThread: {
        id: 't1',
        effectiveWorkspacePath: '/repo',
        runtimeWorkspaceRoots: ['/docs', '/repo']
      } as unknown as Thread
    })
    expect(threadReviewRoots('t1', ['/repo'])).toEqual(['/repo', '/docs'])
  })

  it('deduplicates equivalent primary and runtime roots regardless of slash or case', () => {
    useThreadStore.setState({
      activeThread: {
        id: 't1',
        effectiveWorkspacePath: 'X:\\repo',
        runtimeWorkspaceRoots: ['x:/repo/', 'X:\\docs']
      } as unknown as Thread
    })
    expect(threadReviewRoots('t1', ['X:\\repo'])).toEqual(['X:\\repo', 'X:\\docs'])
  })

  it('preserves distinct POSIX roots that differ only by case', () => {
    useThreadStore.setState({
      activeThread: {
        id: 't1',
        effectiveWorkspacePath: '/srv/Web',
        runtimeWorkspaceRoots: ['/srv/Web', '/srv/web']
      } as unknown as Thread
    })
    expect(threadReviewRoots('t1', ['/srv/Web'])).toEqual(['/srv/Web', '/srv/web'])
  })
})
