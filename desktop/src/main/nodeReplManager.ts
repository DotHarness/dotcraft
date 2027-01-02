import { type BrowserWindow } from 'electron'
import type { BrowserFamily } from '../shared/chromeSetup'
import { browserFamilyOfApp } from '../shared/desktopApps'
import type { BrowserUseImageResult, BrowserUseManager } from './browserUseManager'
import { browserUseManagers } from './browserUseManagers'
import { NodeReplWorkerClient, defaultForkReplWorker, type ForkReplWorker } from './repl/NodeReplWorkerClient'
import { createReplHostContext, handleChromeHostCall } from './repl/nodeReplHost'
import { BROWSER_USE_UNAVAILABLE } from './repl/protocol'
import { computerUseManager } from './computerUse/runtime'
import type { ComputerUseManager } from './computerUse/ComputerUseManager'

export interface NodeReplApprovalRequest {
  evaluationId: string
  approvalType: 'computerUse'
  operation: string
  target: string
  targetLabel?: string
}

export interface NodeReplEvaluateParams {
  threadId: string
  turnId?: string
  evaluationId?: string
  browserSession?: Record<string, unknown>
  code: string
  title?: string
  timeoutMs?: number
  workspacePath?: string
  projectKey?: string
  allowBrowser?: boolean
  allowComputerUse?: boolean
  requestApproval?: (request: NodeReplApprovalRequest, stopped: AbortSignal) => Promise<boolean>
}

type NodeReplBrowserManager = Pick<BrowserUseManager, 'prepareNodeRepl' | 'abortEvaluation' | 'reset' | 'handleBrowserUseElicitation'>

export interface BrowserSessionMetadata {
  protocolVersion: number
  sessionId: string
  threadId?: string
  turnId?: string
  evaluationId: string
  backendId?: string
  isSubagent?: boolean
}

export interface NodeReplEvaluateResult {
  text?: string
  resultText?: string
  images: BrowserUseImageResult[]
  logs: string[]
  error?: string
  surface?: 'browser' | 'computer'
  browserBackend?: 'iab' | 'extension'
  browserFamily?: string
  pageUrl?: string
}

interface NodeReplThreadRuntime {
  worker: NodeReplWorkerClient
  servedBrowser?: boolean
  activeEvaluationId?: string
  activeAbortController?: AbortController
  phase?: string
}

interface NodeReplQueueState {
  tail: Promise<void>
  generation: number
  pending: number
  ownerGenerations: Map<number, number>
}

interface NodeReplEvaluationSlot {
  isStale(): boolean
  ready: Promise<void>
  release(): void
}

function formatError(error: unknown, phase: string | undefined): string {
  const prefix = `phase=${phase ?? 'js-runtime'}`
  if (error instanceof Error) return `${prefix} ${error.name}: ${error.message}`
  return `${prefix} ${String(error)}`
}

class NodeReplEvaluationTimeoutError extends Error {
  constructor(timeoutMs: number, phase: string | undefined) {
    super(`NodeReplJs timed out after ${timeoutMs}ms (phase=${phase ?? 'unknown'}).`)
    this.name = 'NodeReplEvaluationTimeoutError'
  }
}

class NodeReplEvaluationCancelledError extends Error {
  constructor(phase: string | undefined) {
    super(`NodeReplJs cancelled (phase=${phase ?? 'unknown'}).`)
    this.name = 'NodeReplEvaluationCancelledError'
  }
}

class EvaluationTimer {
  private remaining: number
  private startedAt = 0
  private handle: ReturnType<typeof setTimeout> | undefined
  private pauses = 0
  private onExpire: (() => void) | undefined

  constructor(timeoutMs: number) {
    this.remaining = timeoutMs
  }

  start(onExpire: () => void): void {
    this.onExpire = onExpire
    this.arm()
  }

  pause(): () => void {
    if (this.pauses++ === 0 && this.handle) {
      clearTimeout(this.handle)
      this.handle = undefined
      this.remaining -= Date.now() - this.startedAt
    }
    let resumed = false
    return () => {
      if (resumed) return
      resumed = true
      if (--this.pauses === 0 && this.onExpire) this.arm()
    }
  }

  clear(): void {
    clearTimeout(this.handle)
    this.handle = undefined
    this.onExpire = undefined
  }

  private arm(): void {
    this.startedAt = Date.now()
    this.handle = setTimeout(() => this.onExpire?.(), Math.max(0, this.remaining))
  }
}

function newEvaluationId(): string {
  return `node-repl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeBrowserSession(params: NodeReplEvaluateParams, evaluationId: string): BrowserSessionMetadata {
  const raw = params.browserSession ?? {}
  const sessionId = stringField(raw.sessionId) ?? params.threadId
  const turnId = params.turnId ?? stringField(raw.turnId) ?? evaluationId
  return {
    ...raw,
    protocolVersion: 1,
    sessionId,
    threadId: stringField(raw.threadId) ?? params.threadId,
    turnId,
    evaluationId,
    backendId: stringField(raw.backendId),
    ...(raw.isSubagent === true ? { isSubagent: true } : {})
  }
}

export class NodeReplManager {
  private readonly runtimes = new Map<string, NodeReplThreadRuntime>()
  private readonly runtimeOwners = new WeakMap<NodeReplThreadRuntime, number>()
  private readonly evaluationQueues = new Map<string, NodeReplQueueState>()
  private readonly cancelledEvaluations = new Map<string, Set<string>>()

  constructor(
    private readonly browserManager: NodeReplBrowserManager = browserUseManagers,
    private readonly forkWorker: ForkReplWorker = defaultForkReplWorker,
    private readonly computerUse: Pick<ComputerUseManager, 'handleHostCall' | 'handleRunEnded'> = computerUseManager
  ) {}

  async evaluate(owner: BrowserWindow, params: NodeReplEvaluateParams): Promise<NodeReplEvaluateResult> {
    if (!params.threadId || typeof params.code !== 'string') {
      return { error: 'Invalid Node REPL evaluate request.', images: [], logs: [] }
    }

    const evaluationId = params.evaluationId?.trim() || newEvaluationId()
    const slot = this.enqueueEvaluation(params.threadId, owner.webContents.id)
    try {
      await slot.ready
      if (owner.isDestroyed() || slot.isStale() ||
        this.consumeCancelledEvaluation(params.threadId, evaluationId)) {
        return { error: 'NodeReplJs cancelled before it started.', images: [], logs: [] }
      }
      return await this.evaluateNow(owner, params, evaluationId)
    } catch (error) {
      return { error: formatError(error, 'prepare'), images: [], logs: [] }
    } finally {
      slot.release()
    }
  }

  private async evaluateNow(
    owner: BrowserWindow,
    params: NodeReplEvaluateParams,
    evaluationId: string
  ): Promise<NodeReplEvaluateResult> {
    if (params.allowBrowser === false) this.dropBrowserRuntime(params.threadId)
    const runtime = this.getOrCreateRuntime(params.threadId)
    if (params.allowBrowser !== false) runtime.servedBrowser = true
    this.runtimeOwners.set(runtime, owner.webContents.id)
    const browserSession = normalizeBrowserSession(params, evaluationId)
    const abortController = new AbortController()
    runtime.activeEvaluationId = evaluationId
    runtime.activeAbortController = abortController
    runtime.phase = 'prepare'
    let browserRuntime: Awaited<ReturnType<NodeReplBrowserManager['prepareNodeRepl']>> | undefined
    const timeoutMs = Math.max(1_000, Math.min(params.timeoutMs ?? 30_000, 120_000))
    const timer = new EvaluationTimer(timeoutMs)
    let surface: NodeReplEvaluateResult['surface']
    let computerBrowser: BrowserFamily | undefined
    try {
      const result = await this.withTimeout((async () => {
        browserRuntime = await this.browserManager.prepareNodeRepl(owner, {
          threadId: params.threadId, workspacePath: params.workspacePath, projectKey: params.projectKey, evaluationId,
          title: params.title, signal: abortController.signal, browserSession
        })
        if (abortController.signal.aborted) throw new NodeReplEvaluationCancelledError(runtime.phase)
        const workspacePath = params.workspacePath || process.cwd()
        runtime.phase = 'js-runtime'
        return await runtime.worker.evaluate({
          threadId: params.threadId, evaluationId, workspacePath,
          dotcraft: createReplHostContext(workspacePath, { ...browserSession }), browserSession: { ...browserSession },
          browserUnavailable: params.allowBrowser === false
        }, params.code, async (method, value) => {
          if (abortController.signal.aborted) throw new NodeReplEvaluationCancelledError(runtime.phase)
          if (method === 'emitImage') return await browserRuntime!.display(value)
          if (method === 'createElicitation') return await this.browserManager.handleBrowserUseElicitation(params.threadId, value)
          if (method.startsWith('computer.')) {
            if (params.allowComputerUse === false) {
              throw new Error('computer_use_unavailable: enable the Computer plugin in Settings to use dotcraft.computer.')
            }
            surface = 'computer'
            return await this.computerUse.handleHostCall(method.slice('computer.'.length), value, {
              threadId: params.threadId,
              turnId: params.turnId ?? browserSession.turnId,
              evaluationId,
              title: params.title,
              signal: abortController.signal,
              requestApproval: (app, stopped) => params.requestApproval?.({
                evaluationId,
                approvalType: 'computerUse',
                operation: 'use',
                target: app.id,
                targetLabel: app.displayName
              }, stopped) ?? Promise.resolve(false),
              pauseTimeout: () => timer.pause(),
              appUsed: (app) => { computerBrowser = browserFamilyOfApp(app.id) ?? computerBrowser },
              emitImage: async (image) => { await browserRuntime!.display(image) }
            })
          }
          if (params.allowBrowser === false) throw new Error(BROWSER_USE_UNAVAILABLE)
          return await handleChromeHostCall(method, value, workspacePath)
        })
      })(), timer, timeoutMs, abortController.signal, () => runtime.phase)
      const collected = browserRuntime?.collect()
      const browserActivity = surface !== 'computer' ? result.browserActivity : undefined
      const effectiveSurface = surface ?? (browserActivity ? 'browser' : undefined)
      return {
        resultText: result.resultText,
        error: result.error,
        images: collected?.images ?? [],
        logs: [...result.logs, ...(collected?.logs ?? [])],
        surface: effectiveSurface,
        ...(computerBrowser ? { browserFamily: computerBrowser } : {}),
        ...(browserActivity ? {
          browserBackend: browserActivity.backend,
          ...(browserActivity.browserFamily ? { browserFamily: browserActivity.browserFamily } : {}),
          ...(!result.error && browserActivity.pageUrl ? { pageUrl: browserActivity.pageUrl } : {})
        } : {})
      }
    } catch (error: unknown) {
      const outer = error instanceof NodeReplEvaluationTimeoutError || abortController.signal.aborted
      if (outer) {
        abortController.abort()
        this.browserManager.abortEvaluation(params.threadId, evaluationId)
        await runtime.worker.stop()
        this.disposeReplRuntime(params.threadId, runtime)
      } else if (runtime.worker.closed) {
        this.disposeReplRuntime(params.threadId, runtime)
      }
      const collected = browserRuntime?.collect()
      return { error: outer && error instanceof Error ? error.message : formatError(error, runtime.phase),
        images: collected?.images ?? [], logs: [...runtime.worker.logs, ...(collected?.logs ?? [])], surface }
    } finally {
      browserRuntime?.finish()
      if (surface === 'computer') this.computerUse.handleRunEnded(params.threadId)
      if (runtime.activeEvaluationId === evaluationId) {
        runtime.activeEvaluationId = undefined
        runtime.activeAbortController = undefined
        runtime.phase = 'idle'
      }
    }
  }

  private enqueueEvaluation(threadId: string, ownerId: number): NodeReplEvaluationSlot {
    const state = this.getOrCreateQueueState(threadId)
    const generation = state.generation
    const ownerGeneration = state.ownerGenerations.get(ownerId) ?? 0
    state.ownerGenerations.set(ownerId, ownerGeneration)
    const previous = state.tail
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    state.pending += 1
    state.tail = previous.then(() => current)
    return {
      isStale: () => state.generation !== generation || state.ownerGenerations.get(ownerId) !== ownerGeneration,
      ready: previous,
      release: () => {
        state.pending -= 1
        release()
        if (state.pending === 0 && this.evaluationQueues.get(threadId) === state) {
          this.evaluationQueues.delete(threadId)
        }
      }
    }
  }

  private getOrCreateQueueState(threadId: string): NodeReplQueueState {
    const existing = this.evaluationQueues.get(threadId)
    if (existing) return existing
    const created: NodeReplQueueState = {
      tail: Promise.resolve(),
      generation: 0,
      pending: 0,
      ownerGenerations: new Map()
    }
    this.evaluationQueues.set(threadId, created)
    return created
  }

  private consumeCancelledEvaluation(threadId: string, evaluationId: string): boolean {
    const cancelled = this.cancelledEvaluations.get(threadId)
    if (!cancelled?.delete(evaluationId)) return false
    if (cancelled.size === 0) this.cancelledEvaluations.delete(threadId)
    return true
  }

  private cancelQueuedEvaluations(threadId: string): void {
    const state = this.evaluationQueues.get(threadId)
    if (!state) return
    state.generation += 1
  }

  cancel(threadId: string, evaluationId: string): { ok: boolean } {
    const runtime = this.runtimes.get(threadId)
    if (!runtime || runtime.activeEvaluationId !== evaluationId) {
      const queue = this.evaluationQueues.get(threadId)
      if (!queue) return { ok: false }
      let cancelled = this.cancelledEvaluations.get(threadId)
      if (!cancelled) {
        cancelled = new Set<string>()
        this.cancelledEvaluations.set(threadId, cancelled)
      }
      cancelled.add(evaluationId)
      return { ok: true }
    }
    this.cancelQueuedEvaluations(threadId)
    runtime.activeAbortController?.abort(new NodeReplEvaluationCancelledError(runtime.phase))
    this.browserManager.abortEvaluation(threadId, evaluationId)
    return { ok: true }
  }

  reset(threadId: string, options?: { preserveBrowserTabs?: boolean }): { ok: boolean } {
    this.cancelQueuedEvaluations(threadId)
    this.cancelledEvaluations.delete(threadId)
    const runtime = this.runtimes.get(threadId)
    if (runtime) {
      runtime.activeAbortController?.abort(new Error('NodeReplJs reset.'))
      if (runtime.activeEvaluationId) {
        this.browserManager.abortEvaluation(threadId, runtime.activeEvaluationId)
      }
      this.disposeReplRuntime(threadId, runtime)
    }
    const browserReset = options?.preserveBrowserTabs
      ? this.browserManager.reset(threadId, { preserveTabs: true })
      : this.browserManager.reset(threadId)
    return { ok: Boolean(runtime) || browserReset.ok }
  }

  handleNotification(method: string, params: unknown): void {
    if (method !== 'thread/deleted' || !params || typeof params !== 'object') return
    const threadId = (params as { threadId?: unknown }).threadId
    if (typeof threadId === 'string') this.reset(threadId)
  }

  async disposeOwner(ownerId: number): Promise<void> {
    for (const state of this.evaluationQueues.values()) {
      const generation = state.ownerGenerations.get(ownerId)
      if (generation !== undefined) state.ownerGenerations.set(ownerId, generation + 1)
    }
    for (const [threadId, runtime] of [...this.runtimes]) {
      if (this.runtimeOwners.get(runtime) !== ownerId) continue
      runtime.activeAbortController?.abort(new Error('NodeReplJs connection closed.'))
      if (runtime.activeEvaluationId) this.browserManager.abortEvaluation(threadId, runtime.activeEvaluationId)
      this.disposeReplRuntime(threadId, runtime)
      await runtime.worker.stop()
    }
  }

  async disposeAll(): Promise<void> {
    for (const threadId of this.evaluationQueues.keys()) this.cancelQueuedEvaluations(threadId)
    for (const [threadId, runtime] of [...this.runtimes]) {
      runtime.activeAbortController?.abort(new Error('NodeReplJs disposed.'))
      if (runtime.activeEvaluationId) this.browserManager.abortEvaluation(threadId, runtime.activeEvaluationId)
      await runtime.worker.stop()
      this.disposeReplRuntime(threadId, runtime)
    }
    await Promise.all([...this.evaluationQueues.values()].map(state => state.tail))
    this.evaluationQueues.clear()
    this.cancelledEvaluations.clear()
  }

  private getOrCreateRuntime(threadId: string): NodeReplThreadRuntime {
    const existing = this.runtimes.get(threadId)
    if (existing) return existing

    const runtime: NodeReplThreadRuntime = { worker: new NodeReplWorkerClient(this.forkWorker), phase: 'idle' }
    this.runtimes.set(threadId, runtime)
    return runtime
  }

  // Browser handles hold open backend connections, so losing browser control needs a new process.
  private dropBrowserRuntime(threadId: string): void {
    const runtime = this.runtimes.get(threadId)
    if (runtime?.servedBrowser) this.disposeReplRuntime(threadId, runtime)
  }

  private disposeReplRuntime(threadId: string, runtime: NodeReplThreadRuntime): void {
    if (this.runtimes.get(threadId) !== runtime) return
    void runtime.worker.stop()
    this.runtimes.delete(threadId)
  }

  private withTimeout<T>(
    promise: Promise<T>,
    timer: EvaluationTimer,
    timeoutMs: number,
    signal: AbortSignal,
    phase: () => string | undefined
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        timer.clear()
        signal.removeEventListener('abort', onAbort)
      }
      const finish = (callback: () => void) => {
        if (settled) return
        settled = true
        cleanup()
        callback()
      }
      const onAbort = () => {
        const reason = signal.reason
        finish(() => reject(reason instanceof Error
          ? reason
          : new NodeReplEvaluationCancelledError(phase())))
      }
      timer.start(() => finish(() => reject(new NodeReplEvaluationTimeoutError(timeoutMs, phase()))))
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      promise.then(
        (value) => {
          finish(() => resolve(value))
        },
        (error) => {
          finish(() => reject(error))
        }
      )
    })
  }
}

export const nodeReplManager = new NodeReplManager()
