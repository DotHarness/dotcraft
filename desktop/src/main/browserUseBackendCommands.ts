import { BrowserUseBackendError, type BrowserUseBackendCommandContext } from './browserUseBackendServer'

export const BROWSER_USE_MAX_RESULT_BYTES = 1024 * 1024
const MAX_COMMAND_TIMEOUT_MS = 120_000

export interface BackendPendingCommand {
  abortController: AbortController
  evaluationId?: string
  operation: string
}

export interface BackendCommandRuntime {
  pendingBackendCommands: Map<unknown, BackendPendingCommand>
  browserSession?: { evaluationId?: string }
  activeEvaluationId?: string
  activeAbortSignal?: AbortSignal
}

export function backendCommandTimeoutMs(params: Record<string, unknown>, defaultMs: number): number {
  const raw = params.timeoutMs ?? params.timeout_ms ?? params.timeout
  const numeric = Number(raw)
  const requested = Number.isFinite(numeric) && numeric > 0 ? numeric : defaultMs
  return Math.max(1, Math.min(Math.floor(requested), MAX_COMMAND_TIMEOUT_MS))
}

export async function runBackendCommand<T>(
  runtime: BackendCommandRuntime,
  operation: string,
  params: Record<string, unknown>,
  context: BrowserUseBackendCommandContext,
  options: { timeoutMs: number; timeoutData: () => Record<string, unknown> },
  run: (signal: AbortSignal) => Promise<T> | T
): Promise<T> {
  const requestKey = context.requestId ?? Symbol(operation)
  const abortController = new AbortController()
  const evaluationId = runtime.browserSession?.evaluationId ?? runtime.activeEvaluationId
  const activeSignal = runtime.activeAbortSignal
  runtime.pendingBackendCommands.set(requestKey, { abortController, evaluationId, operation })

  if (activeSignal?.aborted || context.signal.aborted) {
    runtime.pendingBackendCommands.delete(requestKey)
    throw BrowserUseBackendError.commandCancelled(`Browser backend command ${operation} was cancelled before it started.`)
  }

  let commandPromise: Promise<T>
  try {
    commandPromise = Promise.resolve(run(abortController.signal))
  } catch (error) {
    runtime.pendingBackendCommands.delete(requestKey)
    throw error
  }
  commandPromise.catch(() => {})

  return await new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      clearTimeout(timeout)
      activeSignal?.removeEventListener('abort', onAbort)
      context.signal.removeEventListener('abort', onAbort)
      abortController.signal.removeEventListener('abort', onAbort)
      runtime.pendingBackendCommands.delete(requestKey)
    }
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const onAbort = () => {
      if (!abortController.signal.aborted) abortController.abort()
      finish(() => reject(BrowserUseBackendError.commandCancelled(`Browser backend command ${operation} was cancelled.`)))
    }
    const timeout = setTimeout(() => {
      finish(() => {
        abortController.abort()
        reject(BrowserUseBackendError.commandTimeout(
          `Browser backend command ${operation} timed out after ${options.timeoutMs}ms.`,
          options.timeoutData()
        ))
      })
    }, options.timeoutMs)

    activeSignal?.addEventListener('abort', onAbort, { once: true })
    context.signal.addEventListener('abort', onAbort, { once: true })
    abortController.signal.addEventListener('abort', onAbort, { once: true })
    commandPromise.then(
      (value) => finish(() => {
        try {
          if (!isResultCapExempt(operation, params)) assertResultWithinLimit(operation, value)
          resolve(value)
        } catch (error) {
          reject(error)
        }
      }),
      (error) => finish(() => reject(normalizeBackendError(error, operation)))
    )
  })
}

export async function queueBackendTabCommand<T>(
  tab: { backendQueue?: Promise<void> },
  run: () => Promise<T> | T,
  signal?: AbortSignal
): Promise<T> {
  const previous = tab.backendQueue ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolveCurrent) => {
    release = resolveCurrent
  })
  tab.backendQueue = previous.catch(() => {}).then(() => current)
  await previous.catch(() => {})
  let released = false
  const releaseQueue = () => {
    if (released) return
    released = true
    release()
  }
  signal?.addEventListener('abort', releaseQueue, { once: true })
  try {
    return await run()
  } finally {
    signal?.removeEventListener('abort', releaseQueue)
    releaseQueue()
  }
}

function isResultCapExempt(operation: string, params: Record<string, unknown>): boolean {
  const trimmed = (value: unknown) => typeof value === 'string' ? value.trim() : undefined
  if (operation === 'executeCdp' && trimmed(params.method) === 'Page.captureScreenshot') return true
  return operation === 'executeUnhandledCommand' && trimmed(params.type) === 'tab_screenshot'
}

export function assertResultWithinLimit(operation: string, value: unknown): void {
  let byteLength = 0
  try {
    byteLength = Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
  } catch {
    byteLength = Buffer.byteLength(String(value), 'utf8')
  }
  if (byteLength > BROWSER_USE_MAX_RESULT_BYTES) {
    throw BrowserUseBackendError.resultTooLarge(
      `${operation} result exceeded ${BROWSER_USE_MAX_RESULT_BYTES} bytes.`,
      { byteLength, maxBytes: BROWSER_USE_MAX_RESULT_BYTES }
    )
  }
}

function normalizeBackendError(error: unknown, operation: string): unknown {
  if (error instanceof BrowserUseBackendError) return error
  if (error instanceof Error) {
    if (/Browser tab is no longer available|Browser backend tab not found/i.test(error.message)) {
      return BrowserUseBackendError.pageClosed(operation)
    }
    return error
  }
  return new BrowserUseBackendError(String(error))
}
