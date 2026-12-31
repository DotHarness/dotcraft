export type RequestPriority = 'critical' | 'interactive' | 'background' | 'idle'

const CRITICAL_METHODS = new Set([
  'thread/resume',
  'thread/start',
  'thread/fork',
  'turn/start',
  'turn/startOrEnqueue',
  'turn/interrupt',
  'turn/steer'
])

const BACKGROUND_METHODS = new Set([
  'plugin/list',
  'model/list',
  'skills/list',
  'mcp/list',
  'mcpServerStatus/list',
  'automation/list',
  'provider/list',
  'command/list'
])

const IDLE_METHODS = new Set(['plugin/desktop/read'])

const COALESCED_READ_METHODS = new Set([
  ...BACKGROUND_METHODS,
  'provider/auth/usage',
  'thread/list',
  'thread/read',
  'thread/turns/list',
  'thread/image/read'
])

const NOTIFICATION_INVALIDATIONS: Record<string, readonly string[]> = {
  'config/changed': [...BACKGROUND_METHODS, 'provider/auth/usage'],
  'mcpServer/startupStatus/updated': ['mcp/list', 'mcpServerStatus/list'],
  'mcpServer/oauthLogin/completed': ['mcp/list', 'mcpServerStatus/list'],
  'plugin/snapshot/updated': [...BACKGROUND_METHODS, 'provider/auth/usage'],
  'automation/updated': ['automation/list'],
  'automation/run/updated': ['automation/list'],
  'provider/auth/updated': ['provider/list', 'model/list', 'provider/auth/usage'],
  'provider/auth/usage/updated': ['provider/auth/usage'],
  'turn/started': ['thread/list', 'thread/read', 'thread/turns/list'],
  'turn/completed': ['thread/list', 'thread/read', 'thread/turns/list', 'provider/auth/usage'],
  'turn/failed': ['thread/list', 'thread/read', 'thread/turns/list', 'provider/auth/usage'],
  'turn/cancelled': ['thread/list', 'thread/read', 'thread/turns/list']
}

const THREAD_READ_METHODS = new Set(['thread/list', 'thread/read', 'thread/turns/list'])

const MAX_CONCURRENT_BACKGROUND = 4
const MAX_IDLE_WAIT_MS = 10_000

interface RequestWaiter {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  onResponse?: (result: unknown) => void
  onError?: (error: unknown) => void
  deadlineMs: number | null
  timeoutMs: number | null
  timer: ReturnType<typeof setTimeout> | null
}

interface PendingEntry {
  method: string
  coalesceKey: string | null
  priority: RequestPriority
  dispatched: boolean
  settled: boolean
  waiters: Set<RequestWaiter>
  dispatch: (
    onResponse?: (result: unknown) => void,
    onError?: (error: unknown) => void,
    timeoutMs?: number | null
  ) => Promise<unknown>
}

export function classifyRequestPriority(method: string): RequestPriority {
  if (CRITICAL_METHODS.has(method)) return 'critical'
  if (BACKGROUND_METHODS.has(method)) return 'background'
  if (IDLE_METHODS.has(method)) return 'idle'
  return 'interactive'
}

export class ClientRequestQueue {
  private readonly inFlightReads = new Map<string, PendingEntry>()
  private readonly backgroundQueue: PendingEntry[] = []
  private readonly idleQueue: PendingEntry[] = []
  private activeCritical = 0
  private activeBackground = 0
  private activeReads = 0

  constructor(private readonly defaultTimeoutMs = 30_000) {}

  enqueue<T>(
    method: string,
    params: unknown,
    dispatch: (
      onResponse?: (result: T) => void,
      onError?: (error: unknown) => void,
      timeoutMs?: number | null
    ) => Promise<T>,
    options?: {
      coalesce?: boolean
      timeoutMs?: number | null
      onResponse?: (result: T) => void
      onError?: (error: unknown) => void
    }
  ): Promise<T> {
    const isRead = COALESCED_READ_METHODS.has(method)
    if (!isRead && !IDLE_METHODS.has(method)) {
      this.inFlightReads.clear()
    }

    const effectiveTimeoutMs = options?.timeoutMs === undefined ? this.defaultTimeoutMs : options.timeoutMs
    const deadlineMs = typeof effectiveTimeoutMs === 'number' && Number.isFinite(effectiveTimeoutMs)
      ? Date.now() + Math.max(0, effectiveTimeoutMs)
      : null

    let resolveWaiter!: (value: T) => void
    let rejectWaiter!: (reason: unknown) => void
    const promise = new Promise<T>((resolve, reject) => {
      resolveWaiter = resolve
      rejectWaiter = reject
    })

    if (deadlineMs !== null && deadlineMs <= Date.now()) {
      const error = createQueueTimeoutError(method, effectiveTimeoutMs!)
      options?.onError?.(error)
      rejectWaiter(error)
      return promise
    }

    const waiter: RequestWaiter = {
      resolve: resolveWaiter as (value: unknown) => void,
      reject: rejectWaiter,
      onResponse: options?.onResponse as ((result: unknown) => void) | undefined,
      onError: options?.onError,
      deadlineMs,
      timeoutMs: effectiveTimeoutMs,
      timer: null
    }

    const coalesceKey = isRead && options?.coalesce !== false ? buildCoalesceKey(method, params) : null
    if (coalesceKey !== null) {
      const existing = this.inFlightReads.get(coalesceKey)
      if (existing && !existing.settled) {
        this.attachWaiter(existing, waiter)
        return promise
      }
    }

    const entry: PendingEntry = {
      method,
      coalesceKey,
      priority: classifyRequestPriority(method),
      dispatched: false,
      settled: false,
      waiters: new Set(),
      dispatch: dispatch as PendingEntry['dispatch']
    }
    if (coalesceKey !== null) {
      this.inFlightReads.set(coalesceKey, entry)
    }
    this.attachWaiter(entry, waiter)

    this.dispatchOrQueue(entry)

    return promise
  }

  invalidateForNotification(method: string): void {
    const exact = NOTIFICATION_INVALIDATIONS[method]
    const targets = exact
      ? new Set(exact)
      : method.startsWith('thread/')
        ? THREAD_READ_METHODS
        : null
    if (!targets) return
    for (const key of [...this.inFlightReads.keys()]) {
      const requestMethod = key.slice(0, key.indexOf('\u0000'))
      if (targets.has(requestMethod)) {
        this.inFlightReads.delete(key)
      }
    }
  }

  clear(reason = new Error('AppServer connection closed')): void {
    this.inFlightReads.clear()
    this.activeCritical = 0
    this.activeBackground = 0
    this.activeReads = 0
    for (const entry of [...this.backgroundQueue.splice(0), ...this.idleQueue.splice(0)]) {
      this.failEntry(entry, reason)
    }
  }

  private canDispatch(priority: RequestPriority): boolean {
    if (priority === 'background') return this.activeCritical === 0 && this.activeBackground < MAX_CONCURRENT_BACKGROUND
    if (priority === 'idle') return this.activeCritical === 0 && this.activeReads === 0
    return true
  }

  private dispatchOrQueue(entry: PendingEntry): void {
    if (this.canDispatch(entry.priority)) {
      this.dispatchEntry(entry)
      return
    }
    this.waitingQueue(entry).push(entry)
    if (entry.priority !== 'idle') return
    setTimeout(() => {
      const index = this.idleQueue.indexOf(entry)
      if (index < 0) return
      this.idleQueue.splice(index, 1)
      this.dispatchEntry(entry)
    }, MAX_IDLE_WAIT_MS)
  }

  private waitingQueue(entry: PendingEntry): PendingEntry[] {
    return entry.priority === 'idle' ? this.idleQueue : this.backgroundQueue
  }

  private attachWaiter(entry: PendingEntry, waiter: RequestWaiter): void {
    entry.waiters.add(waiter)
    if (waiter.deadlineMs !== null) {
      const delay = Math.max(0, waiter.deadlineMs - Date.now())
      waiter.timer = setTimeout(() => {
        waiter.timer = null
        if (!entry.waiters.delete(waiter)) return
        const error = createQueueTimeoutError(entry.method, waiter.timeoutMs ?? 0)
        waiter.onError?.(error)
        waiter.reject(error)
        if (!entry.dispatched && entry.waiters.size === 0) {
          entry.settled = true
          this.removeCoalesced(entry)
          const queue = this.waitingQueue(entry)
          const index = queue.indexOf(entry)
          if (index >= 0) queue.splice(index, 1)
        }
      }, delay)
    }
  }

  private dispatchEntry(entry: PendingEntry): void {
    if (entry.settled || entry.waiters.size === 0) {
      entry.settled = true
      this.removeCoalesced(entry)
      return
    }

    const { timeoutMs: wireTimeoutMs, deadlineMs: dispatchedDeadlineMs } = computeWireBudget(entry.waiters)
    if (wireTimeoutMs !== null && wireTimeoutMs <= 0) {
      this.failEntry(entry, createQueueTimeoutError(entry.method, 0))
      return
    }

    entry.dispatched = true
    if (entry.priority === 'critical') this.activeCritical += 1
    else if (entry.priority === 'background') this.activeBackground += 1
    const isRead = COALESCED_READ_METHODS.has(entry.method)
    if (isRead) this.activeReads += 1

    const notifyResponses = (result: unknown): void => {
      for (const waiter of entry.waiters) waiter.onResponse?.(result)
    }
    const notifyErrors = (error: unknown): void => {
      if (shouldRedispatchAfterTimeout(entry, error, dispatchedDeadlineMs)) return
      for (const waiter of entry.waiters) waiter.onError?.(error)
    }

    let redispatch = false
    entry.dispatch(notifyResponses, notifyErrors, wireTimeoutMs).then(
      (result) => {
        entry.settled = true
        this.removeCoalesced(entry)
        for (const waiter of entry.waiters) {
          clearWaiterTimer(waiter)
          waiter.resolve(result)
        }
        entry.waiters.clear()
      },
      (error) => {
        if (shouldRedispatchAfterTimeout(entry, error, dispatchedDeadlineMs)) {
          redispatch = true
          return
        }
        entry.settled = true
        this.removeCoalesced(entry)
        for (const waiter of entry.waiters) {
          clearWaiterTimer(waiter)
          waiter.reject(error)
        }
        entry.waiters.clear()
      }
    ).finally(() => {
      if (entry.priority === 'critical') this.activeCritical = Math.max(0, this.activeCritical - 1)
      else if (entry.priority === 'background') this.activeBackground = Math.max(0, this.activeBackground - 1)
      if (isRead) this.activeReads = Math.max(0, this.activeReads - 1)
      if (redispatch && !entry.settled && entry.waiters.size > 0) {
        entry.dispatched = false
        this.dispatchOrQueue(entry)
        return
      }
      this.drainWaiting()
    })
  }

  private failEntry(entry: PendingEntry, error: Error): void {
    entry.settled = true
    this.removeCoalesced(entry)
    for (const waiter of entry.waiters) {
      clearWaiterTimer(waiter)
      waiter.onError?.(error)
      waiter.reject(error)
    }
    entry.waiters.clear()
  }

  private removeCoalesced(entry: PendingEntry): void {
    if (entry.coalesceKey !== null && this.inFlightReads.get(entry.coalesceKey) === entry) {
      this.inFlightReads.delete(entry.coalesceKey)
    }
  }

  private drainWaiting(): void {
    while (this.backgroundQueue.length > 0 && this.canDispatch('background')) {
      this.dispatchEntry(this.backgroundQueue.shift()!)
    }
    while (this.idleQueue.length > 0 && this.canDispatch('idle')) {
      this.dispatchEntry(this.idleQueue.shift()!)
    }
  }
}

function shouldRedispatchAfterTimeout(
  entry: PendingEntry,
  error: unknown,
  dispatchedDeadlineMs: number | null
): boolean {
  if (entry.coalesceKey === null || dispatchedDeadlineMs === null || entry.waiters.size === 0) return false
  if (!isWireTimeoutError(error)) return false
  const now = Date.now()
  for (const waiter of entry.waiters) {
    if (waiter.deadlineMs === null || (waiter.deadlineMs > dispatchedDeadlineMs && waiter.deadlineMs > now)) {
      return true
    }
  }
  return false
}

function isWireTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'RequestTimeoutError'
}

function clearWaiterTimer(waiter: RequestWaiter): void {
  if (waiter.timer !== null) {
    clearTimeout(waiter.timer)
    waiter.timer = null
  }
}

function computeWireBudget(waiters: Set<RequestWaiter>): { timeoutMs: number | null; deadlineMs: number | null } {
  let maxDeadline = 0
  for (const waiter of waiters) {
    if (waiter.deadlineMs === null) return { timeoutMs: null, deadlineMs: null }
    maxDeadline = Math.max(maxDeadline, waiter.deadlineMs)
  }
  return {
    timeoutMs: maxDeadline - Date.now(),
    deadlineMs: maxDeadline
  }
}

function createQueueTimeoutError(method: string, timeoutMs: number): Error {
  const error = new Error(`Request '${method}' timed out after ${timeoutMs}ms.`)
  error.name = 'TimeoutError'
  return error
}

function buildCoalesceKey(method: string, params: unknown): string {
  return `${method}\u0000${stableStringify(params)}`
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`
}
