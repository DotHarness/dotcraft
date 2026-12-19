import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgePullSummary } from '../../shared/forgeReferences'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'
import type { PullSnapshotResult } from '../pullSnapshot'
import { DesktopPullWatches } from '../pullWatch/pullWatchService'
import { setPullRequestAutoFixTool } from '../pullWatch/pullWatchTool'
import * as repositories from '../threadPulls/repositories'
import type { ThreadTaskConnection } from '../threadTasks/childThreads'

function readySnapshot(): PullSnapshotResult {
  return {
    status: 'ready',
    snapshot: {
      url: 'https://github.com/owner/repo/pull/12',
      commit: 'aaaaaaa',
      openedByViewer: true,
      fromFork: false,
      canPush: true,
      conflict: false,
      checks: [{ name: 'ci/test', state: 'done', url: '' }],
      comments: []
    }
  }
}

function makeConnection(turnsByThread: Record<string, Array<Record<string, unknown>>>): ThreadTaskConnection {
  return {
    workspacePath: '/repo',
    remote: true,
    project: { id: 'proj-1', name: 'Repo', path: '/repo', running: true },
    async request<T>(method: string, params?: unknown) {
      if (method === 'thread/read') {
        return {
          thread: {
            status: 'active',
            displayName: 'Feature PR',
            gitInfo: { branch: 'feat', originUrl: 'https://github.com/owner/repo.git' },
            runtime: {}
          }
        } as T
      }
      if (method === 'thread/turns/list') {
        const threadId = (params as { threadId: string }).threadId
        return { data: turnsByThread[threadId] ?? [] } as T
      }
      if (method === 'turn/startOrEnqueue') return { turn: { id: 'turn-wake' } } as T
      throw new Error(`Unexpected RPC: ${method}`)
    }
  }
}

describe('SetPullRequestAutoFix authorization', () => {
  it('allows a person Turn and rejects enabling or widening from an Auto-fix event Turn', async () => {
    const pullWatches = new DesktopPullWatches({ filePath: null, readSnapshot: vi.fn(async () => readySnapshot()) })
    const host = {
      pullWatches,
      getPreferences: () => ({ newPullRequests: 'ask' as const, reach: 'push' as const })
    }
    const connection = makeConnection({
      'thread-1': [
        { id: 'turn-event', status: 'running', turnTrigger: DESKTOP_TURN_TRIGGERS.pullRequestAutoFix, items: [] },
        { id: 'turn-person', status: 'completed', turnTrigger: 'user', items: [] }
      ]
    })

    const denied = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12 }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(denied.success).toBe(false)
    expect(denied.errorCode).toBe('UnauthorizedAutoFixChange')

    const allowed = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12, reach: 'push' }, { threadId: 'thread-1', turnId: 'turn-person' })
    expect(allowed.success).toBe(true)
    expect(pullWatches.watchesForThread('thread-1')[0]?.reach).toBe('push')

    const widenDenied = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12, reach: 'reply' }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(widenDenied.success).toBe(false)
    expect(widenDenied.errorCode).toBe('UnauthorizedAutoFixChange')

    const narrowOk = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12, reach: 'fix' }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(narrowOk.success).toBe(true)
    expect(pullWatches.watchesForThread('thread-1')[0]?.reach).toBe('fix')

    const disableOk = await setPullRequestAutoFixTool(connection, host, { enabled: false }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(disableOk.success).toBe(true)
    expect(pullWatches.watchesForThread('thread-1')).toHaveLength(0)
    pullWatches.dispose()
  })

  it('rejects enabling from a non-person Turn when newPullRequests is not set to on', async () => {
    const pullWatches = new DesktopPullWatches({ filePath: null, readSnapshot: vi.fn(async () => readySnapshot()) })
    const host = {
      pullWatches,
      getPreferences: () => ({ newPullRequests: 'ask' as const, reach: 'push' as const })
    }
    const connection = makeConnection({
      'thread-1': [
        { id: 'turn-auto', status: 'running', turnTrigger: 'automation', items: [] }
      ]
    })

    const result = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 15 }, { threadId: 'thread-1', turnId: 'turn-auto' })
    expect(result.success).toBe(false)
    expect(result.errorCode).toBe('UnauthorizedAutoFixChange')
    pullWatches.dispose()
  })

  it('allows standing Turn on preference at or below configured reach, but never from an Auto-fix event Turn', async () => {
    const pullWatches = new DesktopPullWatches({ filePath: null, readSnapshot: vi.fn(async () => readySnapshot()) })
    const host = {
      pullWatches,
      getPreferences: () => ({ newPullRequests: 'on' as const, reach: 'push' as const })
    }
    const connection = makeConnection({
      'thread-1': [
        { id: 'turn-auto', status: 'running', turnTrigger: 'automation', items: [] },
        { id: 'turn-event', status: 'running', turnTrigger: DESKTOP_TURN_TRIGGERS.pullRequestAutoFix, items: [] }
      ]
    })

    const tooWide = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 20, reach: 'reply' }, { threadId: 'thread-1', turnId: 'turn-auto' })
    expect(tooWide.success).toBe(false)

    const fromEvent = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 20, reach: 'push' }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(fromEvent.success).toBe(false)

    const ok = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 20, reach: 'push' }, { threadId: 'thread-1', turnId: 'turn-auto' })
    expect(ok.success).toBe(true)
    pullWatches.dispose()
  })
})

describe('SetPullRequestAutoFix selection', () => {
  const caller = { threadId: 'thread-1', turnId: 'person' }
  const first = 'https://github.com/owner/repo/pull/12'
  const second = 'https://git.example.com/team/nested/project/-/merge_requests/12'

  function setup() {
    const readSnapshot = vi.fn(async () => readySnapshot())
    const pullWatches = new DesktopPullWatches({ filePath: null, readSnapshot })
    const host = {
      pullWatches,
      getPreferences: () => ({ newPullRequests: 'ask' as const, reach: 'push' as const })
    }
    const connection = makeConnection({ 'thread-1': [{ id: 'person', turnTrigger: 'user', items: [] }] })
    const run = (args: Record<string, unknown>, turnId = caller.turnId) =>
      setPullRequestAutoFixTool(connection, host, args, { ...caller, turnId })
    const watches = () => pullWatches.watchesForThread(caller.threadId)
    return { run, watches, connection, readSnapshot, pullWatches }
  }

  let root: string | undefined

  function localProject(connection: ThreadTaskConnection) {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pull-watch-')))
    const primary = join(root, 'primary')
    const attached = join(root, 'attached')
    for (const [path, origin] of [[primary, 'git@github.com:owner/repo.git'], [attached, 'git@git.example.com:team/nested/project.git']]) {
      execFileSync('git', ['init', '-q', '-b', 'feature', path])
      execFileSync('git', ['-C', path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'initial'])
      execFileSync('git', ['-C', path, 'remote', 'add', 'origin', origin])
    }
    connection.remote = false
    connection.workspacePath = root
    connection.getProjectWorkspace = () => ({ cwd: primary, runtimeWorkspaceRoots: [primary, attached] })
    return { primary, attached }
  }

  afterEach(() => {
    vi.restoreAllMocks()
    if (root) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('selects by full origin, keeps separate reaches and rejects ambiguous changes, including disable', async () => {
    const { connection, run, watches, pullWatches } = setup()
    const { primary, attached } = localProject(connection)
    expect((await run({ enabled: true, url: first, reach: 'reply' })).success).toBe(true)
    expect((await run({ enabled: true, url: second }, 'automation')).errorCode).toBe('UnauthorizedAutoFixChange')
    expect((await run({ enabled: true, url: second })).success).toBe(true)
    expect(watches()).toMatchObject([
      { url: first, reach: 'reply', chat: { workspacePath: root, checkoutPath: primary } },
      { url: second, reach: 'push', chat: { workspacePath: root, checkoutPath: attached } }
    ])

    for (const enabled of [true, false]) {
      for (const selector of [{}, { pullRequest: 12 }]) {
        expect((await run({ enabled, ...selector, reach: 'fix' })).success).toBe(false)
      }
    }
    expect((await run({ enabled: true, url: second, reach: 'fix' }, 'automation')).success).toBe(true)
    expect(watches()).toMatchObject([{ url: first, reach: 'reply' }, { url: second, reach: 'fix' }])
    expect((await run({ enabled: false, url: first })).success).toBe(true)
    expect((await run({ enabled: true })).structuredContent).toMatchObject({ url: second, reach: 'fix' })
    expect(watches()).toMatchObject([{ url: second }])
    pullWatches.dispose()
  })

  it('resolves a unique current branch pull or number across roots and never picks the first of several', async () => {
    const { connection, run, watches, pullWatches } = setup()
    const { attached } = localProject(connection)
    const branchPull = vi.spyOn(repositories, 'branchPull').mockImplementation(async ({ repo }) =>
      ({ ...repo, kind: 'pull', number: 12 } as ForgePullSummary))
    expect((await run({ enabled: true })).success).toBe(false)
    expect((await run({ enabled: true, pullRequest: 12 })).success).toBe(false)
    expect(watches()).toHaveLength(0)
    branchPull.mockImplementation(async ({ repo }) =>
      ({ ...repo, kind: 'pull', number: repo.provider === 'github' ? 11 : 12 } as ForgePullSummary))
    expect((await run({ enabled: true, pullRequest: 12 })).structuredContent).toMatchObject({ url: second })
    expect((await run({ enabled: false, pullRequest: 12 })).success).toBe(true)
    branchPull.mockImplementation(async ({ repo, checkoutPath }) =>
      checkoutPath === attached ? { ...repo, kind: 'pull', number: 12 } as ForgePullSummary : null)
    expect((await run({ enabled: true })).structuredContent).toMatchObject({ url: second })
    pullWatches.dispose()
  })

  it('does not change a watch by number when another checkout has a branch request with that number', async () => {
    const { connection, run, watches, pullWatches } = setup()
    localProject(connection)
    expect((await run({ enabled: true, url: first })).success).toBe(true)
    vi.spyOn(repositories, 'branchPull').mockImplementation(async ({ repo }) =>
      ({ ...repo, kind: 'pull', number: 12 } as ForgePullSummary))
    expect((await run({ enabled: true, pullRequest: 12, reach: 'reply' })).success).toBe(false)
    expect(watches()).toMatchObject([{ url: first, reach: 'push' }])
    pullWatches.dispose()
  })

  it('rejects mismatched remote URLs and invalid selectors before reading a snapshot', async () => {
    const { run, readSnapshot, pullWatches } = setup()
    expect((await run({ enabled: true, url: second })).success).toBe(false)
    for (const selector of [{ url: first, pullRequest: 12 }, { url: 'https://github.com/owner/repo/issues/12' }, { url: 12 }]) {
      expect((await run({ enabled: false, ...selector })).errorCode).toBe('InvalidArguments')
    }
    expect(readSnapshot).not.toHaveBeenCalled()
    pullWatches.dispose()
  })
})
