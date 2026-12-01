import { BrowserUseBackendError } from '../browserUseBackendServer'
import type { PageTab } from './pageTab'

const MAX_OPERATION_TIMEOUT_MS = 120_000

interface OperationTrace {
  operation: string
  tabId: number
  startedAt: number
  elapsedMs?: number
  timeoutMs: number
  url: string
  status: 'active' | 'completed' | 'failed' | 'timeout' | 'cancelled' | 'stale'
  error?: string
}

export class EngineOperations {
  private evaluationId: string | undefined
  private active: OperationTrace | undefined
  private history: OperationTrace[] = []

  async run<T>(tab: PageTab, operation: string, run: () => Promise<T>, timeoutMs?: number): Promise<T> {
    this.beginEvaluation(tab.lease.session.evaluation_id)
    if (!tab.lease.isActive()) throw tab.cancelledError(operation)
    const effectiveTimeoutMs = Math.max(1, Math.min(timeoutMs ?? tab.timeouts.operationMs, MAX_OPERATION_TIMEOUT_MS))
    const trace: OperationTrace = {
      operation,
      tabId: tab.id,
      startedAt: Date.now(),
      timeoutMs: effectiveTimeoutMs,
      url: tab.state.url,
      status: 'active'
    }
    this.active = trace
    const pending = run()
    pending.catch(() => {})
    return await new Promise<T>((resolve, reject) => {
      let settled = false
      const finish = (callback: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        callback()
      }
      const timeout = setTimeout(() => finish(() => {
        const message = `Browser operation '${operation}' timed out after ${effectiveTimeoutMs}ms for tab ${tab.id} at ${tab.state.url}.`
        this.finish(trace, 'timeout', message)
        this.appendDiagnostics(tab, message)
        reject(BrowserUseBackendError.commandTimeout(message, { operation, tabId: String(tab.id), url: tab.state.url }))
      }), effectiveTimeoutMs)
      pending.then(
        (value) => finish(() => {
          if (!tab.lease.isActive()) {
            this.finish(trace, 'stale')
            reject(new Error(`Browser operation '${operation}' result arrived after evaluation ${tab.lease.session.evaluation_id} was no longer active for tab ${tab.id} at ${tab.state.url}.`))
            return
          }
          this.finish(trace, 'completed')
          resolve(value)
        }),
        (error) => finish(() => {
          this.finish(trace, 'failed', error instanceof Error ? error.message : String(error))
          reject(error)
        })
      )
    })
  }

  private beginEvaluation(evaluationId: string | undefined): void {
    if (evaluationId === this.evaluationId) return
    this.evaluationId = evaluationId
    this.active = undefined
    this.history = []
  }

  private finish(trace: OperationTrace, status: OperationTrace['status'], error?: string): void {
    if (this.active === trace) this.active = undefined
    trace.elapsedMs = Math.max(0, Date.now() - trace.startedAt)
    trace.status = status
    trace.error = error
    this.history.push({ ...trace })
    this.history = this.history.slice(-8)
  }

  private appendDiagnostics(tab: PageTab, prefix: string): void {
    const traces = [...this.history]
    if (this.active) traces.push({ ...this.active, elapsedMs: Math.max(0, Date.now() - this.active.startedAt) })
    if (traces.length === 0) return
    const tail = traces.slice(-5).map((trace) => {
      const elapsed = trace.elapsedMs ?? Math.max(0, Date.now() - trace.startedAt)
      const error = trace.error ? ` error=${trace.error}` : ''
      return `${trace.operation} status=${trace.status} tab=${trace.tabId} url=${trace.url} elapsedMs=${elapsed} timeoutMs=${trace.timeoutMs}${error}`
    })
    tab.lease.log(`${prefix}\nRecent browser operations:\n${tail.join('\n')}`)
  }
}
