import { describe, expect, it, vi } from 'vitest'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'
import type { PullSnapshotResult } from '../pullSnapshot'
import { DesktopPullWatches } from '../pullWatch/pullWatchService'
import { setPullRequestAutoFixTool } from '../pullWatch/pullWatchTool'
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
    project: { id: 'proj-1', name: 'Repo', path: '/repo', running: true },
    request: vi.fn(async (method: string, params?: unknown) => {
      if (method === 'thread/read') {
        return {
          thread: {
            status: 'active',
            displayName: 'Feature PR',
            gitInfo: { branch: 'feat', originUrl: 'https://github.com/owner/repo.git' },
            runtime: {}
          }
        }
      }
      if (method === 'thread/turns/list') {
        const threadId = (params as { threadId: string }).threadId
        return { data: turnsByThread[threadId] ?? [] }
      }
      if (method === 'turn/startOrEnqueue') return { turn: { id: 'turn-wake' } }
      throw new Error(`Unexpected RPC: ${method}`)
    })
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
    expect(pullWatches.watchForThread('thread-1')?.reach).toBe('push')

    const widenDenied = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12, reach: 'reply' }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(widenDenied.success).toBe(false)
    expect(widenDenied.errorCode).toBe('UnauthorizedAutoFixChange')

    const narrowOk = await setPullRequestAutoFixTool(connection, host, { enabled: true, pullRequest: 12, reach: 'fix' }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(narrowOk.success).toBe(true)
    expect(pullWatches.watchForThread('thread-1')?.reach).toBe('fix')

    const disableOk = await setPullRequestAutoFixTool(connection, host, { enabled: false }, { threadId: 'thread-1', turnId: 'turn-event' })
    expect(disableOk.success).toBe(true)
    expect(pullWatches.watchForThread('thread-1')).toBeUndefined()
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
