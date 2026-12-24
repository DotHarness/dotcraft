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
  'automations/list',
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
}

interface QueuedBackgroundTask {
  key: string | null
  run: () => void
  reject: (error: Error) => void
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

  enqueue<T>(
    method: string,
    params: unknown,
    dispatch: (onResponse?: (result: T) => void) => Promise<T>,
    options?: {
      coalesce?: boolean
      onResponse?: (result: T) => void
    }
  ): Promise<T> {
    const isRead = COALESCED_READ_METHODS.has(method)
    if (!isRead) {
      this.inFlightReads.clear()
    }

    const coalesceKey = isRead && options?.coalesce !== false ? buildCoalesceKey(method, params) : null
    if (coalesceKey !== null) {
      const existing = this.inFlightReads.get(coalesceKey)
      if (existing) {
        if (options?.onResponse) {
          existing.onResponses.push(options.onResponse as (result: unknown) => void)
        }
        return existing.promise as Promise<T>
      }
    }

    const priority = classifyRequestPriority(method)
    const onResponses: ((result: unknown) => void)[] = options?.onResponse
      ? [options.onResponse as (result: unknown) => void]
      : []

    let resolveOuter!: (value: T) => void
    let rejectOuter!: (reason: unknown) => void
    const promise = new Promise<T>((resolve, reject) => {
      resolveOuter = resolve
      rejectOuter = reject
    })

    const entry: CoalescedEntry = { promise, onResponses }
    if (coalesceKey !== null) {
      this.inFlightReads.set(coalesceKey, entry)
    }

    const notifyResponses = onResponses.length > 0 || coalesceKey !== null
      ? (result: T): void => {
        for (const callback of onResponses) callback(result)
      }
      : undefined

    const execute = (): void => {
      if (priority === 'critical') this.activeCritical += 1
      else if (priority === 'background') this.activeBackground += 1

      dispatch(notifyResponses).then(
        (result) => {
          if (coalesceKey !== null && this.inFlightReads.get(coalesceKey) === entry) {
            this.inFlightReads.delete(coalesceKey)
          }
          resolveOuter(result)
        },
        (error) => {
          if (coalesceKey !== null && this.inFlightReads.get(coalesceKey) === entry) {
            this.inFlightReads.delete(coalesceKey)
          }
          rejectOuter(error)
        }
      ).finally(() => {
        if (priority === 'critical') this.activeCritical = Math.max(0, this.activeCritical - 1)
        else if (priority === 'background') this.activeBackground = Math.max(0, this.activeBackground - 1)
        this.drainBackground()
      })
    }

    if (priority === 'background' && (this.activeCritical > 0 || this.activeBackground >= MAX_CONCURRENT_BACKGROUND)) {
      this.backgroundQueue.push({
        key: coalesceKey,
        run: execute,
        reject: (error) => {
          if (coalesceKey !== null && this.inFlightReads.get(coalesceKey) === entry) {
            this.inFlightReads.delete(coalesceKey)
          }
          rejectOuter(error)
        }
      })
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
