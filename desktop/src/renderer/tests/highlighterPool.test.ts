import { describe, expect, it, vi } from 'vitest'
import { HighlighterPool } from '../highlight/pool/highlighterPool'
import { createBackend, type BackendState, type HighlightBackend } from '../highlight/pool/backend'
import type {
  HighlightRequestMessage,
  HighlightResultMessage,
  WorkerRequestMessage,
  WorkerResponseMessage
} from '../highlight/pool/protocol'
import type { FileHighlightResult } from '../highlight/types'

const RESULT: FileHighlightResult = { lines: [[{ text: 'x' }]], highlighted: true }

function controllableBackend(slots = 1): HighlightBackend & {
  requests: HighlightRequestMessage[]
  settle: () => Promise<void>
} {
  const pending: (() => void)[] = []
  const requests: HighlightRequestMessage[] = []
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
        pending.push(() => {
          busy--
          resolve({ type: 'result', id: request.id, requestType: 'file', result: RESULT })
        })
      })
    },
    settle: async () => {
      while (pending.length > 0) pending.shift()?.()
      await Promise.resolve()
      await Promise.resolve()
    },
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

  it('evicts the oldest entry once the cache is full', async () => {
    const backend = controllableBackend()
    const pool = new HighlighterPool({ backend, cacheSize: 2 })

    for (const key of ['a', 'b', 'c']) {
      pool.requestFile({}, fileRequest(key), vi.fn())
      await backend.settle()
    }

    expect(pool.peekFile('a')).toBeUndefined()
    expect(pool.peekFile('b')).toBe(RESULT)
    expect(pool.peekFile('c')).toBe(RESULT)
  })

  it('dispatches work queued before the backend finished starting', async () => {
    let ready = false
    let resolveReady = (): void => {}
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = () => { ready = true; resolve() }
    })
    const requests: HighlightRequestMessage[] = []
    const backend: HighlightBackend = {
      state: 'initialized',
      totalSlots: 1,
      busySlots: 0,
      get freeSlots() { return ready ? 1 : 0 },
      workersFailed: false,
      ready: () => readyPromise,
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

    pool.terminate()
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

describe('PoolBackend lazy spawning and idle termination', () => {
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

      const first = backend.run({ type: 'file', id: 1, request: fileRequest('a') })
      await vi.waitFor(() => expect(workers[0]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(1)

      const second = backend.run({ type: 'file', id: 2, request: fileRequest('b') })
      await vi.waitFor(() => expect(workers[1]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(2)

      const third = backend.run({ type: 'file', id: 3, request: fileRequest('c') })
      workers[0].completeNext()
      await expect(first).resolves.toMatchObject({ type: 'result', requestType: 'file' })
      await vi.waitFor(() => expect(workers[0].pending).toHaveLength(1))
      expect(workers).toHaveLength(2)

      workers[1].completeNext()
      workers[0].completeNext()
      await expect(second).resolves.toMatchObject({ type: 'result', requestType: 'file' })
      await expect(third).resolves.toMatchObject({ type: 'result', requestType: 'file' })

      vi.advanceTimersByTime(3 * 60 * 1000)
      expect(workers[0].terminated).toBe(true)
      expect(workers[1].terminated).toBe(true)

      const fourth = backend.run({ type: 'file', id: 4, request: fileRequest('d') })
      await vi.waitFor(() => expect(workers[2]?.pending).toHaveLength(1))
      expect(workers).toHaveLength(3)
      workers[2].completeNext()
      await expect(fourth).resolves.toMatchObject({ type: 'result', requestType: 'file' })
      backend.terminate()
    } finally {
      globalThis.Worker = originalWorker
      vi.useRealTimers()
    }
  })
})
