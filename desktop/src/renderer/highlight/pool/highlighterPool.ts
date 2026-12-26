import { createBackend, type BackendOptions, type BackendState, type HighlightBackend } from './backend'
import { HighlightCache } from './lru'
import type { HighlightTask } from './protocol'
import type {
  DiffHighlightRequest,
  DiffHighlightResult,
  FileHighlightRequest,
  FileHighlightResult
} from '../types'

export type HighlightSubscriber = object

export interface HighlighterPoolStats {
  managerState: BackendState
  totalWorkers: number
  busyWorkers: number
  workersFailed: boolean
  queuedTasks: number
  activeTasks: number
  fileCacheSize: number
  diffCacheSize: number
}

export interface HighlighterPoolOptions extends BackendOptions {
  backend?: HighlightBackend
}

const IDLE_WORKER_MS = 30_000
const CACHE_CLEAR_MS = 5 * 60_000

type TaskResult = FileHighlightResult | DiffHighlightResult

interface Task {
  id: number
  message: HighlightTask
  highlightKey: string | undefined
  subscribers: Map<HighlightSubscriber, (result: TaskResult) => void>
  /** Exempt from cancellation: a priming task has no subscriber by construction. */
  primeCache: boolean
}

export class HighlighterPool {
  private backendInstance: HighlightBackend | undefined
  private readonly cache = new HighlightCache()
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private cacheTimer: ReturnType<typeof setTimeout> | undefined
  private readonly queued: Task[] = []
  private readonly active = new Map<number, Task>()
  private readonly taskByKey = new Map<string, Task>()
  private readonly taskBySubscriber = new Map<HighlightSubscriber, Task>()
  private readonly statListeners = new Set<(stats: HighlighterPoolStats) => void>()
  private nextTaskId = 0
  private broadcastHandle: number | undefined

  constructor(private readonly options: HighlighterPoolOptions = {}) {}

  // React can remount the same pool after effect cleanup.
  private get backend(): HighlightBackend {
    this.backendInstance ??= this.options.backend ?? createBackend(this.options)
    return this.backendInstance
  }

  requestFile(
    subscriber: HighlightSubscriber,
    request: FileHighlightRequest,
    onResult: (result: FileHighlightResult) => void
  ): FileHighlightResult | undefined {
    return this.request(subscriber, { type: 'file', id: 0, request }, onResult)
  }

  requestDiff(
    subscriber: HighlightSubscriber,
    request: DiffHighlightRequest,
    onResult: (result: DiffHighlightResult) => void
  ): DiffHighlightResult | undefined {
    return this.request(subscriber, { type: 'diff', id: 0, request }, onResult)
  }

  peekFile(cacheKey: string | undefined): FileHighlightResult | undefined {
    return this.cache.get(keyFor('file', cacheKey)) as FileHighlightResult | undefined
  }

  peekDiff(cacheKey: string | undefined): DiffHighlightResult | undefined {
    return this.cache.get(keyFor('diff', cacheKey)) as DiffHighlightResult | undefined
  }

  primeFile(request: FileHighlightRequest): void {
    this.prime({ type: 'file', id: 0, request })
  }

  primeDiff(request: DiffHighlightRequest): void {
    this.prime({ type: 'diff', id: 0, request })
  }

  release(subscriber: HighlightSubscriber): void {
    const task = this.taskBySubscriber.get(subscriber)
    if (task === undefined) return
    this.taskBySubscriber.delete(subscriber)
    task.subscribers.delete(subscriber)
    if (task.primeCache || task.subscribers.size > 0) return
    const index = this.queued.indexOf(task)
    if (index !== -1) {
      this.queued.splice(index, 1)
      this.forgetKey(task)
    }
    this.scheduleBroadcast()
  }

  getStats(): HighlighterPoolStats {
    return {
      managerState: this.backend.state,
      totalWorkers: this.backend.totalSlots,
      busyWorkers: this.backend.busySlots,
      workersFailed: this.backend.workersFailed,
      queuedTasks: this.queued.length,
      activeTasks: this.active.size,
      ...this.cache.counts
    }
  }

  /** Updates are coalesced to one per frame. */
  subscribeToStats(listener: (stats: HighlighterPoolStats) => void): () => void {
    this.statListeners.add(listener)
    listener(this.getStats())
    return () => { this.statListeners.delete(listener) }
  }

  terminate(): void {
    this.queued.length = 0
    this.active.clear()
    this.taskByKey.clear()
    this.taskBySubscriber.clear()
    clearTimeout(this.idleTimer)
    clearTimeout(this.cacheTimer)
    this.cache.clear()
    this.backendInstance?.terminate()
    this.backendInstance = undefined
  }

  private request<Result extends TaskResult>(
    subscriber: HighlightSubscriber,
    message: HighlightTask,
    callback: (result: Result) => void
  ): Result | undefined {
    this.release(subscriber)
    const highlightKey = keyFor(message.type, message.request.cacheKey)
    const cached = this.cache.get(highlightKey)
    if (cached !== undefined) {
      this.scheduleCacheClear()
      this.scheduleIdle()
      return cached as Result
    }
    const onResult = callback as (result: TaskResult) => void
    const shared = highlightKey === undefined ? undefined : this.taskByKey.get(highlightKey)
    if (shared !== undefined) {
      shared.subscribers.set(subscriber, onResult)
      this.taskBySubscriber.set(subscriber, shared)
      this.scheduleBroadcast()
      return
    }
    const task: Task = {
      id: this.nextTaskId++,
      message,
      highlightKey,
      subscribers: new Map([[subscriber, onResult]]),
      primeCache: false
    }
    this.taskBySubscriber.set(subscriber, task)
    this.enqueue(task)
  }

  private prime(message: HighlightTask): void {
    const highlightKey = keyFor(message.type, message.request.cacheKey)
    if (highlightKey === undefined || this.cache.has(highlightKey)) return
    const existing = this.taskByKey.get(highlightKey)
    if (existing !== undefined) {
      existing.primeCache = true
      return
    }
    this.enqueue({
      id: this.nextTaskId++,
      message,
      highlightKey,
      subscribers: new Map(),
      primeCache: true
    })
  }

  private enqueue(task: Task): void {
    clearTimeout(this.idleTimer)
    this.queued.push(task)
    if (task.highlightKey !== undefined) this.taskByKey.set(task.highlightKey, task)
    this.scheduleBroadcast()
    this.drain()
    if (this.queued.length > 0) void this.backend.ready().then(() => this.drain()).catch(() => undefined)
  }

  private drain(): void {
    while (this.queued.length > 0 && this.backend.freeSlots > 0) {
      const task = this.queued.shift() as Task
      this.active.set(task.id, task)
      void this.run(task)
    }
    this.scheduleBroadcast()
  }

  private async run(task: Task): Promise<void> {
    try {
      const response = await this.backend.run({ ...task.message, id: task.id })
      if (!this.active.has(task.id)) return
      if (task.highlightKey !== undefined) {
        this.cache.set(task.highlightKey, response.result)
        this.scheduleCacheClear()
      }
      for (const [, callback] of task.subscribers) callback(response.result)
    } catch {
      // A failed tokenization leaves the caller on its plain-text fallback.
    } finally {
      if (this.active.delete(task.id)) {
        this.forgetKey(task)
        for (const [subscriber] of task.subscribers) this.taskBySubscriber.delete(subscriber)
        task.subscribers.clear()
        this.drain()
        this.scheduleIdle()
      }
    }
  }

  private scheduleIdle(): void {
    if (this.active.size || this.queued.length) return
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.backend.terminateWorkers()
      this.cache.trimIdle()
      this.scheduleBroadcast()
    }, IDLE_WORKER_MS)
  }

  private scheduleCacheClear(): void {
    clearTimeout(this.cacheTimer)
    this.cacheTimer = setTimeout(() => {
      this.cache.clear()
      this.scheduleBroadcast()
    }, CACHE_CLEAR_MS)
  }

  private forgetKey(task: Task): void {
    if (task.highlightKey === undefined) return
    if (this.taskByKey.get(task.highlightKey) === task) this.taskByKey.delete(task.highlightKey)
  }

  private scheduleBroadcast(): void {
    if (this.statListeners.size === 0 || this.broadcastHandle !== undefined) return
    this.broadcastHandle = scheduleFrame(() => {
      this.broadcastHandle = undefined
      const stats = this.getStats()
      for (const listener of this.statListeners) listener(stats)
    })
  }
}

function scheduleFrame(callback: () => void): number {
  return typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(() => callback())
    : (setTimeout(callback, 0) as unknown as number)
}

function keyFor(type: 'file' | 'diff', cacheKey: string | undefined): string | undefined {
  return cacheKey === undefined ? undefined : `${type}:${cacheKey}`
}
