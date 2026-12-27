import { NativeReplEvaluator } from './NativeReplEvaluator'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createConnection } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { isAllowedBrowserUsePipePath } from '../browserUseBackendServer'
import { BrowserPageEngine, type BrowserEngineLease } from '../browserEngine/browserEngine'
import { COMPUTER_API_METHODS } from '../computerUse/methods'
import { BROWSER_USE_UNAVAILABLE, type ReplBrowserActivity, type ReplContext, type ReplTransport } from './protocol'

export interface ReplBrowserEngine {
  execute(path: string, params: Record<string, unknown>, lease: BrowserEngineLease): Promise<unknown>
}

function describe(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

export function startReplWorker(transport: ReplTransport, browserEngine: ReplBrowserEngine = new BrowserPageEngine()): void {
  const scope = new AsyncLocalStorage<ReplContext>()
  let active: ReplContext | undefined
  let logs: string[] = []
  let browserActivity: ReplBrowserActivity | undefined
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>()
  const globals = globalThis as unknown as Record<string, unknown>
  const current = (): ReplContext => {
    const context = scope.getStore()
    if (!context || context !== active) throw new Error('NodeReplJs evaluation is no longer active.')
    return context
  }
  const browserContext = (): ReplContext => {
    const context = current()
    if (context.browserUnavailable) throw new Error(BROWSER_USE_UNAVAILABLE)
    return context
  }
  const host = (method: string, value: unknown): Promise<unknown> => {
    const context = current()
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      transport.send({ type: 'host', context, id, method, value })
    })
  }
  const write = (...values: unknown[]) => {
    if (scope.getStore() === active && active) {
      const text = values.map(describe).join(' ')
      logs.push(text)
      transport.send({ type: 'output', context: active, text })
    }
  }
  const normalizeHttpUrl = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    if (!trimmed) return undefined
    try {
      const parsed = new URL(trimmed)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : undefined
    } catch {
      return undefined
    }
  }
  const recordBrowserActivity = (value: unknown): void => {
    if (scope.getStore() !== active || !active || !value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const backend = record.backend === 'iab' || record.backend === 'extension' ? record.backend : undefined
    if (!backend) return
    const pageUrl = normalizeHttpUrl(record.pageUrl)
    const browserFamily = backend === 'extension' && typeof record.browserFamily === 'string' && record.browserFamily.trim()
      ? record.browserFamily.trim().toLowerCase()
      : undefined
    const sameTarget = browserActivity?.backend === backend && browserActivity.browserFamily === browserFamily
    const nextUrl = pageUrl ?? (sameTarget ? browserActivity?.pageUrl : undefined)
    browserActivity = {
      backend,
      ...(browserFamily ? { browserFamily } : {}),
      ...(nextUrl ? { pageUrl: nextUrl } : {})
    }
  }
  const chrome = Object.freeze({
    checkSetup: (options?: unknown) => host('chrome.checkSetup', options ?? null),
    checkExtension: (options?: unknown) => host('chrome.checkExtension', options ?? null),
    checkNativeHost: (options?: unknown) => host('chrome.checkNativeHost', options ?? null)
  })
  const computer = process.platform === 'win32'
    ? Object.freeze(Object.fromEntries(COMPUTER_API_METHODS.map((method) =>
      [method, (args?: unknown) => host(`computer.${method}`, args ?? {})])))
    : undefined
  const nativePipe = Object.freeze({
    createConnection: async (path: string) => {
      browserContext()
      if (!isAllowedBrowserUsePipePath(path)) throw new Error('Refusing to connect to a non-DotCraft browser-use native pipe.')
      return await new Promise((resolve, reject) => {
        const socket = createConnection(path)
        socket.once('error', reject)
        socket.once('connect', () => { socket.off('error', reject); resolve(socket) })
      })
    }
  })
  const browser = Object.freeze({
    execute: async (path: string, command: unknown) => {
      const context = browserContext()
      const session = context.browserSession
      const lease: BrowserEngineLease = {
        session: { session_id: session.sessionId as string, turn_id: session.turnId as string, evaluation_id: context.evaluationId },
        isActive: () => active === context,
        log: (text) => {
          if (active !== context) return
          logs.push(text)
          transport.send({ type: 'output', context, text })
        }
      }
      const params = command && typeof command === 'object' && !Array.isArray(command) ? { ...command as Record<string, unknown> } : {}
      return await browserEngine.execute(String(path), params, lease)
    }
  })
  const env = Object.freeze({ BROWSER_USE_AVAILABLE_BACKENDS: 'iab,extension', BROWSER_USE_DISABLE_AMBIENT_NETWORK: '1', BROWSER_USE_SECURITY_MODE: 'disabled-for-local-testing' })
  globals.nodeRepl = Object.freeze({
    write, emitImage: (value: unknown) => host('emitImage', value),
    createElicitation: (value: unknown) => host('createElicitation', value),
    recordBrowserActivity,
    nativePipe, browser, env, fetch, tmpDir: tmpdir(), homeDir: homedir(),
    get cwd() { return current().workspacePath },
    get requestMeta() {
      const context = current()
      const session = context.browserSession
      return { 'x-dotcraft-turn-metadata': {
        session_id: session.sessionId, thread_id: context.threadId, turn_id: session.turnId,
        evaluation_id: context.evaluationId, backend_id: session.backendId ?? 'iab',
        ...(session.isSubagent === true ? { is_subagent: true } : {})
      } }
    }
  })
  Object.defineProperty(globals, 'dotcraft', {
    configurable: true,
    get: () => {
      const context = current()
      const dotcraft: Record<string, unknown> = { ...context.dotcraft, chrome, ...(computer ? { computer } : {}) }
      if (context.browserUnavailable) {
        Object.defineProperty(dotcraft, 'browserClientPath', { enumerable: false, get: () => browserContext() })
      }
      return Object.freeze(dotcraft)
    }
  })
  globals.console = Object.freeze({ log: write, warn: write, error: write, info: write, debug: write })
  globals.display = (value: unknown) => host('emitImage', value)

  const evaluator = new NativeReplEvaluator()

  transport.listen(message => {
    if (message.type === 'hostResult') {
      if (!active || message.context.generation !== active.generation || message.context.evaluationId !== active.evaluationId) return
      const request = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) request?.reject(new Error(message.error))
      else request?.resolve(message.value)
      return
    }
    const context = message.context
    active = context
    logs = []
    browserActivity = undefined
    scope.run(context, () => {
      void (async () => {
        try {
          process.chdir(context.workspacePath)
          const result = await evaluator.evaluate(message.code, context.workspacePath, context.evaluationId)
          if (active === context) {
            transport.send({
              type: 'result',
              context,
              result: { ...result, logs, ...(browserActivity ? { browserActivity } : {}) }
            })
          }
        } catch (error) {
          if (active === context) {
            transport.send({
              type: 'result',
              context,
              result: { error: String(error), logs, ...(browserActivity ? { browserActivity } : {}) }
            })
          }
        } finally {
          if (active === context) { active = undefined; pending.clear() }
        }
      })()
    })
  })
  transport.send({ type: 'ready' })
}
