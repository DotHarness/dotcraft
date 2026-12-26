import { describe, expect, it, vi } from 'vitest'
import { HighlighterPool } from '../highlight/pool/highlighterPool'
import { createBackend, type BackendState, type HighlightBackend } from '../highlight/pool/backend'
import type {
  HighlightRequestMessage,
  HighlightResultMessage,
  HighlightTask,
  WorkerRequestMessage,
  WorkerResponseMessage
} from '../highlight/pool/protocol'
import type { DiffHighlightResult, FileHighlightResult } from '../highlight/types'

const RESULT: FileHighlightResult = { lines: [[{ text: 'x' }]], highlighted: true }

const DIFF_RESULT: DiffHighlightResult = { deletion: [], addition: RESULT.lines, highlighted: true }

function controllableBackend(slots = 1): HighlightBackend & {
  requests: HighlightTask[]
  settle: (result?: FileHighlightResult) => Promise<void>
} {
  const pending: ((result: FileHighlightResult) => void)[] = []
  const requests: HighlightTask[] = []
  let busy = 0

  return {
    state: 'initialized' as BackendState,
    totalSlots: slots,
    get busySlots() { return busy },
    get freeSlots() { return slots - busy },
    workersFailed: false,
    requests,
    ready: () => Promise.resolve(),
    run: (request) => {
      requests.push(request)
      busy++
      return new Promise<HighlightResultMessage>((resolve) => {
        pending.push((result) => {
          busy--
          resolve(request.type === 'file'
            ? { type: 'result', id: request.id, requestType: 'file', result }
            : { type: 'result', id: request.id, requestType: 'diff', result: DIFF_RESULT })
        })
      })
    },
    settle: async (result = RESULT) => {
      while (pending.length > 0) pending.shift()?.(result)
      await Promise.resolve()
      await Promise.resolve()
    },
    terminateWorkers: vi.fn(),
    terminate: () => {}
  }
}

function fileRequest(cacheKey: string): { cacheKey: string; name: string; contents: string } {
  return { cacheKey, name: 'a.ts', contents: 'const x = 1' }
}

describe('HighlighterPool', () => {
  it('shares one task between subscribers and returns the cached result synchronously afterwards', async () => {
    const backend = controllableBackend()
    const pool = new HighlighterPool({ backend })
    const a = vi.fn()
    const b = vi.fn()

    expect(pool.requestFile({}, fileRequest('k'), a)).toBeUndefined()
    pool.requestFile({}, fileRequest('k'), b)

    expect(backend.requests).toHaveLength(1)
    await backend.settle()
    expect(a).toHaveBeenCalledWith(RESULT)
    expect(b).toHaveBeenCalledWith(RESULT)

    expect(pool.requestFile({}, fileRequest('k'), vi.fn())).toBe(RESULT)
    expect(backend.requests).toHaveLength(1)
  })

  it('drops a queued task once its last subscriber goes away', async () => {
    const backend = controllableBackend(1)
    const pool = new HighlighterPool({ backend })
    const held = {}
    const leaving = {}

    pool.requestFile(held, fileRequest('first'), vi.fn())
    pool.requestFile(leaving, fileRequest('second'), vi.fn())
    expect(backend.requests).toHaveLength(1)

    pool.release(leaving)
    await backend.settle()

    expect(backend.requests.map((request) => request.request.cacheKey)).toEqual(['first'])
  })

  it('keeps a priming task alive without subscribers and skips priming cached content', async () => {
    const backend = controllableBackend(1)
    const pool = new HighlighterPool({ backend })

    pool.requestFile({}, fileRequest('first'), vi.fn())
    pool.primeFile(fileRequest('warm'))
    await backend.settle()
    await backend.settle()

    expect(backend.requests.map((request) => request.request.cacheKey)).toEqual(['first', 'warm'])
    expect(pool.peekFile('warm')).toBe(RESULT)

    pool.primeFile(fileRequest('warm'))
    expect(backend.requests).toHaveLength(2)
  })

  it('shares the 100-entry limit across files and diffs without sharing their keys', async () => {
    const backend = controllableBackend()
    const pool = new HighlighterPool({ backend })
    for (let i = 0; i < 99; i++) {
      pool.primeFile(fileRequest(String(i)))
      await backend.settle()
    }
    const diff = { cacheKey: '0', name: 'a.ts', deletion: [], addition: [] }
    pool.primeDiff(diff)
    await backend.settle()
    expect(pool.requestDiff({}, diff, vi.fn())).toBe(DIFF_RESULT)
    expect(pool.peekFile('0')).toBe(RESULT)

    pool.primeFile(fileRequest('new'))
    await backend.settle()
    expect(pool.getStats()).toMatchObject({ fileCacheSize: 99, diffCacheSize: 1 })
    expect(pool.peekFile('1')).toBeUndefined()
    expect(pool.peekDiff('0')).toBe(DIFF_RESULT)
  })

  it('evicts by bytes and delivers oversized results without displacing cached ones', async () => {
    const backend = controllableBackend()
    const pool = new HighlighterPool({ backend })
    const large = { lines: [[{ text: 'a'.repeat(450 * 1024) }]], highlighted: true }
    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      pool.primeFile(fileRequest(key))
      await backend.settle(large)
    }
    expect(pool.peekFile('a')).toBeUndefined()
    expect(pool.peekFile('b')).toBe(large)

    const oversized = { lines: [[{ text: 'a'.repeat(512 * 1024) }]], highlighted: true }
    const receive = vi.fn()
    pool.requestFile({}, fileRequest('oversized'), receive)
    await backend.settle(oversized)
    expect(receive).toHaveBeenCalledWith(oversized)
    expect(pool.peekFile('oversized')).toBeUndefined()
    expect(pool.getStats().fileCacheSize).toBe(4)
  })

  it('trims to the latest small results after 30s idle and clears them after 5min', async () => {
    vi.useFakeTimers()
    try {
      const backend = controllableBackend()
      const pool = new HighlighterPool({ backend })
      for (const [key, size] of [['older', 80], ['recent', 80], ['large', 160]] as const) {
        pool.primeFile(fileRequest(key))
        await backend.settle({ lines: [[{ text: 'a'.repeat(size * 1024) }]], highlighted: true })
      }

      vi.advanceTimersByTime(30_000)
      expect(pool.peekFile('large')).toBeUndefined()
      expect(pool.peekFile('older')).toBeUndefined()
      expect(pool.peekFile('recent')).toBeDefined()

      vi.advanceTimersByTime(4 * 60_000)
      expect(pool.requestFile({}, fileRequest('recent'), vi.fn())).toBeDefined()
      vi.advanceTimersByTime(30_000)
      expect(pool.peekFile('recent')).toBeDefined()
      vi.advanceTimersByTime(270_000)
      expect(pool.peekFile('recent')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('dispatches work queued before the backend finished starting', async () => {
    let ready = false
    let resolveReady = (): void => {}
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = () => { ready = true; resolve() }
    })
    const requests: HighlightTask[] = []
    const backend: HighlightBackend = {
      state: 'initialized',
      totalSlots: 1,
      busySlots: 0,
      get freeSlots() { return ready ? 1 : 0 },
      workersFailed: false,
      ready: () => readyPromise,
      terminateWorkers: vi.fn(),
      run: (request) => {
        requests.push(request)
        return Promise.resolve({ type: 'result', id: request.id, requestType: 'file', result: RESULT })
      },
      terminate: () => {}
    }
    const pool = new HighlighterPool({ backend })
    const onResult = vi.fn()

    pool.requestFile({}, fileRequest('k'), onResult)
    expect(requests).toHaveLength(0)

    resolveReady()
    await readyPromise
    await Promise.resolve()
    await Promise.resolve()

    expect(requests).toHaveLength(1)
    expect(onResult).toHaveBeenCalledWith(RESULT)
  })

  it('forgets cached results when terminated and stays usable afterwards', async () => {
    const backend = controllableBackend()
    const pool = new HighlighterPool({ backend })
    pool.requestFile({}, fileRequest('k'), vi.fn())
    await backend.settle()
    expect(pool.peekFile('k')).toBe(RESULT)

    const stale = vi.fn()
    pool.requestFile({}, fileRequest('pending'), stale)
    pool.terminate()
    await backend.settle()
    expect(stale).not.toHaveBeenCalled()
    expect(pool.peekFile('pending')).toBeUndefined()
    expect(pool.peekFile('k')).toBeUndefined()

    const onResult = vi.fn()
    pool.requestFile({}, fileRequest('k'), onResult)
    await backend.settle()
    expect(onResult).toHaveBeenCalledWith(RESULT)
  })

  it('reports pool activity to stat subscribers', () => {
    const backend = controllableBackend(2)
    const pool = new HighlighterPool({ backend })
    const stats = vi.fn()

    pool.subscribeToStats(stats)
    expect(stats).toHaveBeenCalledWith(expect.objectContaining({
      managerState: 'initialized',
      totalWorkers: 2,
      workersFailed: false
    }))

    pool.requestFile({}, fileRequest('k'), vi.fn())
    expect(pool.getStats()).toMatchObject({ activeTasks: 1, busyWorkers: 1 })
  })

  it('leaves the caller on plain text when the backend fails', async () => {
    const failing: HighlightBackend = {
      state: 'initialized',
      totalSlots: 1,
      busySlots: 0,
      freeSlots: 1,
      workersFailed: true,
      ready: () => Promise.resolve(),
      run: () => Promise.reject(new Error('boom')),
      terminateWorkers: vi.fn(),
      terminate: () => {}
    }
    const pool = new HighlighterPool({ backend: failing })
    const onResult = vi.fn()

    pool.requestFile({}, fileRequest('k'), onResult)
    await Promise.resolve()
    await Promise.resolve()

    expect(onResult).not.toHaveBeenCalled()
    expect(pool.peekFile('k')).toBeUndefined()
  })
})

class FakeWorker {
  private listeners = new Map<string, Set<(event: MessageEvent<WorkerResponseMessage>) => void>>()
  terminated = false
  pending: HighlightRequestMessage[] = []

  addEventListener(type: string, listener: (event: MessageEvent<WorkerResponseMessage>) => void): void {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }

  postMessage(message: WorkerRequestMessage): void {
    if (message.type === 'initialize') {
      queueMicrotask(() => this.emit({ type: 'initialized', id: message.id }))
      return
    }
    this.pending.push(message)
  }

  completeNext(): void {
    const next = this.pending.shift()
    if (!next) return
    this.emit({ type: 'result', id: next.id, requestType: next.type, result: RESULT })
  }

  terminate(): void {
    this.terminated = true
  }

  private emit(data: WorkerResponseMessage): void {
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data } as MessageEvent<WorkerResponseMessage>)
    }
  }
}

describe('HighlighterPool lazy spawning and idle termination', () => {
  it('defaults to 2 slots, spawns workers lazily, and reclaims them after idle timeout', async () => {
    vi.useFakeTimers()
    const originalWorker = globalThis.Worker
    globalThis.Worker = FakeWorker as unknown as typeof Worker
    try {
      const workers: FakeWorker[] = []
      const backend = createBackend({
        workerFactory: () => {
          const worker = new FakeWorker()
          workers.push(worker)
          return worker as unknown as Worker
        }
      })

      expect(backend.totalSlots).toBe(2)
      await backend.ready()
      expect(workers).toHaveLength(0)

      const pool = new HighlighterPool({ backend })
      const request = (key: string) => new Promise<FileHighlightResult>((resolve) => {
        pool.requestFile({}, fileRequest(key), resolve)
      })
      const first = request('a')
      await vi.waitFor(() => expect(workers[0]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(1)

      const second = request('b')
      await vi.waitFor(() => expect(workers[1]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(2)

      const third = request('c')
      workers[0].completeNext()
      await expect(first).resolves.toBe(RESULT)
      await vi.waitFor(() => expect(workers[0].pending).toHaveLength(1))
      expect(workers).toHaveLength(2)

      workers[1].completeNext()
      await expect(second).resolves.toBe(RESULT)
      vi.advanceTimersByTime(30_000)
      expect(workers[0].terminated).toBe(false)
      workers[0].completeNext()
      await expect(third).resolves.toBe(RESULT)

      vi.advanceTimersByTime(29_999)
      expect(workers[1].terminated).toBe(false)
      vi.advanceTimersByTime(1)
      expect(workers[0].terminated).toBe(true)
      expect(workers[1].terminated).toBe(true)

      const fourth = request('d')
      await vi.waitFor(() => expect(workers[2]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(3)
      workers[2].completeNext()
      await expect(fourth).resolves.toBe(RESULT)
      pool.terminate()
    } finally {
      globalThis.Worker = originalWorker
      vi.useRealTimers()
    }
  })
})
