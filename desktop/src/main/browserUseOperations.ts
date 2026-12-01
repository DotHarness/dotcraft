import { BrowserUseBackendError } from './browserUseBackendServer'

const MAX_OPERATION_TIMEOUT_MS = 120_000

export interface BrowserUseOperationTrace {
  operation: string
  tabId: string
  startedAt: number
  elapsedMs?: number
  timeoutMs: number
  url: string
  status: 'active' | 'completed' | 'failed' | 'timeout' | 'cancelled' | 'stale'
  error?: string
}

export interface BrowserUseOperationRuntime {
  activeOperation?: BrowserUseOperationTrace
  operationHistory: BrowserUseOperationTrace[]
  logs: string[]
  activeAbortSignal?: AbortSignal
  activeEvaluationId?: string
}

function finishOperation(
  runtime: BrowserUseOperationRuntime,
  trace: BrowserUseOperationTrace,
  status: BrowserUseOperationTrace['status'],
  error?: string
): void {
  if (runtime.activeOperation === trace) runtime.activeOperation = undefined
  trace.elapsedMs = Math.max(0, Date.now() - trace.startedAt)
  trace.status = status
  trace.error = error
  runtime.operationHistory.push({ ...trace })
  runtime.operationHistory = runtime.operationHistory.slice(-8)
}

export function recordActiveOperation(runtime: BrowserUseOperationRuntime, status: BrowserUseOperationTrace['status'], error?: string): void {
  if (!runtime.activeOperation) return
  finishOperation(runtime, runtime.activeOperation, status, error)
}

export function appendOperationDiagnostics(runtime: BrowserUseOperationRuntime, prefix: string): void {
  const traces = [...runtime.operationHistory]
  if (runtime.activeOperation) traces.push({
    ...runtime.activeOperation,
    elapsedMs: Math.max(0, Date.now() - runtime.activeOperation.startedAt)
  })
  if (traces.length === 0) return
  const tail = traces.slice(-5).map((trace) => {
    const elapsed = trace.elapsedMs ?? Math.max(0, Date.now() - trace.startedAt)
    const error = trace.error ? ` error=${trace.error}` : ''
    return `${trace.operation} status=${trace.status} tab=${trace.tabId} url=${trace.url} elapsedMs=${elapsed} timeoutMs=${trace.timeoutMs}${error}`
  })
  runtime.logs.push(`${prefix}\nRecent browser operations:\n${tail.join('\n')}`)
}

export async function runBrowserOperation<T>(
  runtime: BrowserUseOperationRuntime,
  tab: { id: string; url(): string },
  operation: string,
  run: () => Promise<T> | T,
  timeoutMs: number
): Promise<T> {
  const signal = runtime.activeAbortSignal
  const evaluationId = runtime.activeEvaluationId
  if (signal?.aborted) {
    throw new Error(`Browser operation '${operation}' was cancelled for tab ${tab.id}.`)
  }
  const effectiveTimeoutMs = Math.max(1, Math.min(timeoutMs, MAX_OPERATION_TIMEOUT_MS))
  const trace: BrowserUseOperationTrace = {
    operation,
    tabId: tab.id,
    startedAt: Date.now(),
    timeoutMs: effectiveTimeoutMs,
    url: tab.url(),
    status: 'active'
  }
  runtime.activeOperation = trace

  let operationPromise: Promise<T>
  try {
    operationPromise = Promise.resolve(run())
  } catch (error) {
    finishOperation(runtime, trace, 'failed', error instanceof Error ? error.message : String(error))
    throw error
  }
  operationPromise.catch(() => {})

  return await new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', onAbort)
      callback()
    }
    const onAbort = () => {
      finish(() => {
        finishOperation(runtime, trace, 'cancelled')
        reject(new Error(`Browser operation '${operation}' was cancelled for tab ${tab.id} at ${tab.url()}.`))
      })
    }
    const timeout = setTimeout(() => {
      finish(() => {
        const message = `Browser operation '${operation}' timed out after ${effectiveTimeoutMs}ms for tab ${tab.id} at ${tab.url()}.`
        finishOperation(runtime, trace, 'timeout', message)
        appendOperationDiagnostics(runtime, message)
        reject(BrowserUseBackendError.commandTimeout(message, { operation, tabId: tab.id, url: tab.url() }))
      })
    }, effectiveTimeoutMs)

    signal?.addEventListener('abort', onAbort, { once: true })
    operationPromise.then(
      (value) => finish(() => {
        if (signal?.aborted) {
          finishOperation(runtime, trace, 'cancelled')
          reject(new Error(`Browser operation '${operation}' was cancelled for tab ${tab.id} at ${tab.url()}.`))
        } else if (evaluationId && runtime.activeEvaluationId !== evaluationId) {
          finishOperation(runtime, trace, 'stale')
          reject(new Error(`Browser operation '${operation}' result arrived after evaluation ${evaluationId} was no longer active for tab ${tab.id} at ${tab.url()}.`))
        } else {
          finishOperation(runtime, trace, 'completed')
          resolve(value)
        }
      }),
      (error) => finish(() => {
        finishOperation(runtime, trace, 'failed', error instanceof Error ? error.message : String(error))
        reject(error)
      })
    )
  })
}
