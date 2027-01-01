import { describe, expect, it, vi } from 'vitest'
import {
  createRemoteThreadReadAhead,
  REMOTE_READ_AHEAD_SETTLE_MS,
  type RemoteThreadReadAheadState
} from '../stores/remoteThreadReadAhead'
import type { ThreadObservationTarget } from '../utils/threadObservationScope'
import type { ThreadSummary, Turn } from '../types/thread'

function summary(id: string, lastActiveAt: string, extra: Partial<ThreadSummary> = {}): ThreadSummary {
  return {
    id,
    displayName: id,
    status: 'active',
    originChannel: 'dotcraft-desktop',
    createdAt: '2026-11-01T00:00:00Z',
    lastActiveAt,
    workspacePath: '/remote/ws',
    ...extra
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('remoteThreadReadAhead', () => {
  it('reads ahead up to five most recently active remote threads sequentially after settling', async () => {
    vi.useFakeTimers()
    try {
      const remoteKey = 'remote:device-1:proj-1'
      const reads: string[] = []
      const pending = new Map<string, ReturnType<typeof deferred<{ turns: Turn[]; nextCursor: string | null }>>>()
      const state: RemoteThreadReadAheadState = {
        connected: true,
        workspaceKey: remoteKey,
        connectionKey: remoteKey,
        connectionId: 'conn-1',
        capabilities: null,
        threadListWorkspaceKey: remoteKey,
        threadList: [
          summary('t-old', '2026-11-01T00:00:00Z'),
          summary('t-1', '2026-11-07T00:00:00Z'),
          summary('t-archived', '2026-11-08T00:00:00Z', { status: 'archived' }),
          summary('t-2', '2026-11-06T00:00:00Z'),
          summary('t-3', '2026-11-05T00:00:00Z'),
          summary('t-4', '2026-11-04T00:00:00Z'),
          summary('t-5', '2026-11-03T00:00:00Z'),
          summary('t-6', '2026-11-02T00:00:00Z')
        ],
        activeThreadId: null,
        restoringThreadId: null,
        isWarm: () => false,
        isLive: () => false
      }

      const controller = createRemoteThreadReadAhead({
        getState: () => state,
        isTargetCurrent: (target) => target.connectionKey === remoteKey && target.connectionId === 'conn-1',
        readTurns: (_target, threadId) => {
          reads.push(threadId)
          const req = deferred<{ turns: Turn[]; nextCursor: string | null }>()
          pending.set(threadId, req)
          return req.promise
        }
      })

      controller.schedule()
      expect(reads).toEqual([])
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(reads).toEqual(['t-1'])

      for (const id of ['t-1', 't-2', 't-3', 't-4', 't-5']) {
        const req = pending.get(id)!
        req.resolve({
          turns: [{ id: `turn-${id}`, threadId: id, status: 'completed', startedAt: '2026-11-07T00:00:00Z', items: [] }],
          nextCursor: `cursor-${id}`
        })
        await vi.advanceTimersByTimeAsync(0)
      }

      expect(reads).toEqual(['t-1', 't-2', 't-3', 't-4', 't-5'])
      const target1: ThreadObservationTarget = {
        threadId: 't-1', workspaceKey: remoteKey, connectionKey: remoteKey, connectionId: 'conn-1', capabilities: null
      }
      const entry = controller.take(target1)
      expect(entry?.turns.map(turn => turn.id)).toEqual(['turn-t-1'])
      expect(entry?.turnCursor).toBe('cursor-t-1')
      expect(controller.take(target1)).toBeUndefined()
      controller.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips local workspaces and pauses while an active thread restoration is in flight', async () => {
    vi.useFakeTimers()
    try {
      const reads: string[] = []
      let restoringThreadId: string | null = 't-active'
      let connectionKey = '/local/workspace'
      const state = (): RemoteThreadReadAheadState => ({
        connected: true,
        workspaceKey: connectionKey,
        connectionKey,
        connectionId: 'conn-1',
        capabilities: null,
        threadListWorkspaceKey: connectionKey,
        threadList: [summary('t-1', '2026-11-07T00:00:00Z')],
        activeThreadId: null,
        restoringThreadId,
        isWarm: () => false,
        isLive: () => false
      })
      const controller = createRemoteThreadReadAhead({
        getState: state,
        isTargetCurrent: () => true,
        readTurns: async (_target, id) => {
          reads.push(id)
          return { turns: [], nextCursor: null }
        }
      })

      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(reads).toEqual([])

      connectionKey = 'remote:device-1:proj-1'
      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(reads).toEqual([])

      restoringThreadId = null
      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(reads).toEqual(['t-1'])
      controller.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('exposes an in-flight preview when a thread is opened before read-ahead finishes and retries failed reads on update', async () => {
    vi.useFakeTimers()
    try {
      const remoteKey = 'remote:device-1:proj-1'
      let req = deferred<{ turns: Turn[]; nextCursor: string | null }>()
      let lastActiveAt = '2026-11-07T00:00:00Z'
      let activeThreadId: string | null = null
      let attempts = 0
      const target: ThreadObservationTarget = {
        threadId: 't-1', workspaceKey: remoteKey, connectionKey: remoteKey, connectionId: 'conn-1', capabilities: null
      }

      const controller = createRemoteThreadReadAhead({
        getState: () => ({
          connected: true,
          workspaceKey: remoteKey,
          connectionKey: remoteKey,
          connectionId: 'conn-1',
          capabilities: null,
          threadListWorkspaceKey: remoteKey,
          threadList: [summary('t-1', lastActiveAt)],
          activeThreadId,
          restoringThreadId: null,
          isWarm: () => false,
          isLive: () => false
        }),
        isTargetCurrent: () => true,
        readTurns: () => {
          attempts += 1
          return req.promise
        }
      })

      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(attempts).toBe(1)

      req.reject(new Error('network blip'))
      await Promise.resolve()
      await Promise.resolve()
      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(attempts).toBe(1)

      lastActiveAt = '2026-11-07T01:00:00Z'
      req = deferred()
      controller.schedule()
      await vi.advanceTimersByTimeAsync(REMOTE_READ_AHEAD_SETTLE_MS)
      expect(attempts).toBe(2)

      const inFlight = controller.peekInFlight(target)
      expect(inFlight).toBeDefined()
      activeThreadId = 't-1'
      req.resolve({
        turns: [{ id: 'turn-1', threadId: 't-1', status: 'completed', startedAt: lastActiveAt, items: [] }],
        nextCursor: 'older'
      })
      const entry = await inFlight
      expect(entry?.turns.map(t => t.id)).toEqual(['turn-1'])
      expect(controller.take(target)).toBeUndefined()
      controller.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
