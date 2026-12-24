export type RequestPriority = 'critical' | 'interactive' | 'background'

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

const COALESCED_READ_METHODS = new Set([
  ...BACKGROUND_METHODS,
  'thread/list',
  'thread/read',
  'thread/turns/list',
  'thread/image/read'
])

const MAX_CONCURRENT_BACKGROUND = 4

interface CoalescedEntry {
  promise: Promise<unknown>
  onResponses: ((result: unknown) => void)[]
  onErrors: ((error: unknown) => void)[]
}

interface QueuedBackgroundTask {
  run: () => void
  expire: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export function classifyRequestPriority(method: string): RequestPriority {
  if (CRITICAL_METHODS.has(method)) return 'critical'
  if (BACKGROUND_METHODS.has(method)) return 'background'
  return 'interactive'
}

export class ClientRequestQueue {
  private readonly inFlightReads = new Map<string, CoalescedEntry>()
  private readonly backgroundQueue: QueuedBackgroundTask[] = []
  private activeCritical = 0
  private activeBackground = 0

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
    if (!isRead) {
      this.inFlightReads.clear()
    }

    const effectiveTimeoutMs = options?.timeoutMs === undefined ? this.defaultTimeoutMs : options.timeoutMs
    const coalesceKey = isRead && options?.coalesce !== false
      ? buildCoalesceKey(method, params, effectiveTimeoutMs)
      : null
    if (coalesceKey !== null) {
      const existing = this.inFlightReads.get(coalesceKey)
      if (existing) {
        if (options?.onResponse) {
          existing.onResponses.push(options.onResponse as (result: unknown) => void)
        }
        if (options?.onError) {
          existing.onErrors.push(options.onError)
        }
        return existing.promise as Promise<T>
      }
    }

    const priority = classifyRequestPriority(method)
    const onResponses: ((result: unknown) => void)[] = options?.onResponse
      ? [options.onResponse as (result: unknown) => void]
      : []
    const onErrors: ((error: unknown) => void)[] = options?.onError ? [options.onError] : []
    const deadlineMs = typeof effectiveTimeoutMs === 'number' && Number.isFinite(effectiveTimeoutMs)
      ? Date.now() + Math.max(0, effectiveTimeoutMs)
      : null

    let resolveOuter!: (value: T) => void
    let rejectOuter!: (reason: unknown) => void
    const promise = new Promise<T>((resolve, reject) => {
      resolveOuter = resolve
      rejectOuter = reject
    })

    const entry: CoalescedEntry = { promise, onResponses, onErrors }
    if (coalesceKey !== null) {
      this.inFlightReads.set(coalesceKey, entry)
    }

    const clearCoalesced = (): void => {
      if (coalesceKey !== null && this.inFlightReads.get(coalesceKey) === entry) {
        this.inFlightReads.delete(coalesceKey)
      }
    }

    const failLocally = (error: Error): void => {
      clearCoalesced()
      for (const callback of onErrors) callback(error)
      rejectOuter(error)
    }

    const notifyResponses = onResponses.length > 0 || coalesceKey !== null
      ? (result: T): void => {
        for (const callback of onResponses) callback(result)
      }
      : undefined
    const notifyErrors = onErrors.length > 0 || coalesceKey !== null
      ? (error: unknown): void => {
        for (const callback of onErrors) callback(error)
      }
      : undefined

    const execute = (): void => {
      let wireTimeoutMs = options?.timeoutMs
      if (deadlineMs !== null) {
        const remainingMs = deadlineMs - Date.now()
        if (remainingMs <= 0) {
          failLocally(createQueueTimeoutError(method, effectiveTimeoutMs!))
          return
        }
        wireTimeoutMs = remainingMs
      }

      if (priority === 'critical') this.activeCritical += 1
      else if (priority === 'background') this.activeBackground += 1

      dispatch(notifyResponses, notifyErrors, wireTimeoutMs).then(
        (result) => {
          clearCoalesced()
          resolveOuter(result)
        },
        (error) => {
          clearCoalesced()
          rejectOuter(error)
        }
      ).finally(() => {
        if (priority === 'critical') this.activeCritical = Math.max(0, this.activeCritical - 1)
        else if (priority === 'background') this.activeBackground = Math.max(0, this.activeBackground - 1)
        this.drainBackground()
      })
    }

    if (priority === 'background' && (this.activeCritical > 0 || this.activeBackground >= MAX_CONCURRENT_BACKGROUND)) {
      if (deadlineMs !== null && deadlineMs <= Date.now()) {
        failLocally(createQueueTimeoutError(method, effectiveTimeoutMs!))
        return promise
      }
      const task: QueuedBackgroundTask = {
        run: () => {
          if (task.timer !== null) {
            clearTimeout(task.timer)
            task.timer = null
          }
          execute()
        },
        expire: () => {
          task.timer = null
          const index = this.backgroundQueue.indexOf(task)
          if (index < 0) return
          this.backgroundQueue.splice(index, 1)
          failLocally(createQueueTimeoutError(method, effectiveTimeoutMs!))
        },
        reject: (error) => {
          if (task.timer !== null) {
            clearTimeout(task.timer)
            task.timer = null
          }
          failLocally(error)
        },
        timer: null
      }
      if (deadlineMs !== null) {
        task.timer = setTimeout(task.expire, Math.max(0, deadlineMs - Date.now()))
      }
      this.backgroundQueue.push(task)
    } else {
      execute()
    }

    return promise
  }

  clear(reason = new Error('AppServer connection closed')): void {
    this.inFlightReads.clear()
    this.activeCritical = 0
    this.activeBackground = 0
    while (this.backgroundQueue.length > 0) {
      this.backgroundQueue.shift()?.reject(reason)
    }
  }

  private drainBackground(): void {
    while (
      this.activeCritical === 0
      && this.activeBackground < MAX_CONCURRENT_BACKGROUND
      && this.backgroundQueue.length > 0
    ) {
      this.backgroundQueue.shift()?.run()
    }
  }
}

function createQueueTimeoutError(method: string, timeoutMs: number): Error {
  const error = new Error(`Request '${method}' timed out after ${timeoutMs}ms while queued.`)
  error.name = 'TimeoutError'
  return error
}

function buildCoalesceKey(method: string, params: unknown, timeoutMs: number | null): string {
  return `${method}\u0000${timeoutMs ?? 'none'}\u0000${stableStringify(params)}`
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
