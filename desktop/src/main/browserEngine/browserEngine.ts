import { assertResultWithinLimit } from '../browserUseBackendCommands'
import { BrowserUseBackendError } from '../browserUseBackendServer'
import { readClipboard, readClipboardText, writeClipboard, writeClipboardText } from './clipboard'
import { connectBrowserUsePipe, type EngineBackend } from './engineConnection'
import { EngineOperations } from './engineOperations'
import { FRAME_AUTO_ATTACH } from './frames'
import { waitForLoad } from './loadState'
import { domCuaNodeInfo, focusedFrameTarget, locatorOperation } from './locators'
import { devLogs, recordConsoleEvent, tabsContent } from './pageData'
import {
  EngineTabState,
  PageTab,
  type BackendCall,
  type BrowserEngineLease,
  type BrowserEngineSession,
  type EngineTimeouts
} from './pageTab'
import { captureScreenshot } from './screenshot'
import { domSnapshot } from './snapshot'

export type { BrowserEngineLease } from './pageTab'
export type { EngineBackend } from './engineConnection'

export const BROWSER_ENGINE_COMMANDS: ReadonlySet<string> = new Set([
  'tabs_content',
  'tab_dev_logs',
  'tab_clipboard_read_text',
  'tab_clipboard_write_text',
  'tab_clipboard_read',
  'tab_clipboard_write',
  'playwright_locator_operation',
  'playwright_dom_snapshot',
  'playwright_wait_for_load_state',
  'dom_cua_node_info',
  'focused_frame_evaluate',
  'tab_screenshot'
])

const MAX_COMMAND_TIMEOUT_MS = 120_000
const OPERATION = 'executeUnhandledCommand'

export interface BrowserEngineOptions {
  connect?: (path: string) => Promise<EngineBackend>
  timeouts?: Partial<EngineTimeouts>
}

interface BackendState {
  backend: EngineBackend
  tabs: Map<number, EngineTabState>
  session?: BrowserEngineSession
}

export class BrowserPageEngine {
  private readonly backends = new Map<string, Promise<BackendState>>()
  private readonly operations = new EngineOperations()
  private readonly connect: (path: string) => Promise<EngineBackend>
  private readonly timeouts: EngineTimeouts

  constructor(options: BrowserEngineOptions = {}) {
    this.connect = options.connect ?? connectBrowserUsePipe
    this.timeouts = { operationMs: 10_000, blankTabReadyMs: 5_000, ...options.timeouts }
  }

  async execute(path: string, params: Record<string, unknown>, lease: BrowserEngineLease): Promise<unknown> {
    const type = typeof params.type === 'string' ? params.type.trim() : ''
    try {
      if (!BROWSER_ENGINE_COMMANDS.has(type)) throw BrowserUseBackendError.unsupportedApi(`executeUnhandledCommand(${type})`)
      if (!lease.isActive()) throw BrowserUseBackendError.commandCancelled(`Browser command ${type} was cancelled before it started.`)
      const backend = await this.backend(path)
      backend.session = lease.session
      const timeoutMs = commandTimeoutMs(params, this.timeouts.operationMs)
      const deadline = Date.now() + timeoutMs
      const call: BackendCall = async (method, commandParams) => {
        if (!lease.isActive()) throw BrowserUseBackendError.commandCancelled(`Browser command ${type} was cancelled.`)
        const result = await backend.backend.request(method, {
          ...commandParams,
          timeoutMs: Math.max(1, Math.min(deadline - Date.now(), MAX_COMMAND_TIMEOUT_MS)),
          ...lease.session
        })
        if (!lease.isActive()) throw BrowserUseBackendError.commandCancelled(`Browser command ${type} result arrived after its evaluation ended.`)
        return result
      }
      const tabFor = (id: number) => new PageTab(id, this.tabState(backend, id), call, lease, this.timeouts, this.operations)
      const value = await withTimeout(this.run(type, params, tabFor, call), timeoutMs, type, params)
      if (type !== 'tab_screenshot') assertResultWithinLimit(OPERATION, value)
      return value
    } catch (error) {
      throw normalizeError(error)
    }
  }

  private async run(
    type: string,
    params: Record<string, unknown>,
    tabFor: (id: number) => PageTab,
    call: BackendCall
  ): Promise<unknown> {
    if (type === 'tabs_content') {
      return await tabsContent(params, async (url) => {
        const created = await call('createTab', { url, hidden: true }) as { id?: unknown }
        const tab = tabFor(Number(created.id))
        try {
          await this.ensureReady(tab)
        } catch (error) {
          await tab.command('close_tab').catch(() => {})
          throw error
        }
        return tab
      }, async (tab) => {
        await tab.command('close_tab')
      })
    }
    const tab = tabFor(commandTabId(params))
    await this.ensureReady(tab)
    switch (type) {
      case 'tab_dev_logs':
        return devLogs(tab, params)
      case 'tab_clipboard_read_text':
        return { text: await readClipboardText(tab) }
      case 'tab_clipboard_write_text':
        await writeClipboardText(tab, params.text)
        return {}
      case 'tab_clipboard_read':
        return { items: await readClipboard(tab) }
      case 'tab_clipboard_write':
        await writeClipboard(tab, params.items)
        return {}
      case 'playwright_locator_operation':
        return { value: await locatorOperation(tab, params.descriptor, params.operation, params.payload) }
      case 'playwright_dom_snapshot':
        return { dom_snapshot: await domSnapshot(tab) }
      case 'playwright_wait_for_load_state':
        await waitForLoad(tab, typeof params.state === 'string' && params.state.trim() ? params.state.trim() : 'load', commandTimeoutMs(params, this.timeouts.operationMs))
        return {}
      case 'dom_cua_node_info':
        return await domCuaNodeInfo(tab, params.node_id)
      case 'tab_screenshot':
        return await captureScreenshot(tab, params)
      default: {
        if (typeof params.expression !== 'string') throw BrowserUseBackendError.invalidArgument('focused_frame_evaluate requires an expression.')
        const target = await focusedFrameTarget(tab)
        return { value: await tab.executeJavaScript(params.expression, 'focusedFrame.evaluate', true, target) }
      }
    }
  }

  private async backend(path: string): Promise<BackendState> {
    let pending = this.backends.get(path)
    if (!pending) {
      pending = this.connect(path).then((backend) => {
        const state: BackendState = { backend, tabs: new Map() }
        backend.onEvent((method, params) => this.handleEvent(state, method, params))
        backend.onClose(() => {
          if (this.backends.get(path) === pending) this.backends.delete(path)
        })
        return state
      })
      this.backends.set(path, pending)
      pending.catch(() => this.backends.delete(path))
    }
    return await pending
  }

  private tabState(backend: BackendState, id: number): EngineTabState {
    let state = backend.tabs.get(id)
    if (!state) {
      state = new EngineTabState()
      backend.tabs.set(id, state)
    }
    return state
  }

  private async ensureReady(tab: PageTab): Promise<void> {
    if (!tab.state.ready) {
      const ready = this.prepareTab(tab)
      tab.state.ready = ready
      ready.catch(() => {
        if (tab.state.ready === ready) tab.state.ready = null
      })
    }
    await tab.state.ready
  }

  // Re-arming auto-attach replays every out-of-process frame, including frames attached before this connection existed.
  private async prepareTab(tab: PageTab): Promise<void> {
    await tab.call('attach', { tabId: tab.id })
    await tab.snapshot()
    await tab.cdp('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false })
    await tab.cdp('Target.setAutoAttach', FRAME_AUTO_ATTACH)
    await tab.cdp('Page.enable')
    await tab.cdp('Runtime.enable')
  }

  private handleEvent(backend: BackendState, method: string, params: Record<string, unknown>): void {
    if (method !== 'onCDPEvent') return
    const source = (params.source ?? {}) as { tabId?: unknown; sessionId?: unknown }
    const state = backend.tabs.get(Number(source.tabId))
    if (!state) return
    const event = typeof params.method === 'string' ? params.method : ''
    const eventParams = params.params && typeof params.params === 'object' ? params.params as Record<string, unknown> : {}
    const sessionId = typeof source.sessionId === 'string' ? source.sessionId : undefined
    if (event === 'Inspector.detached' && !sessionId) {
      state.ready = null
      state.frames.clear()
    }
    if (!sessionId) trackMainFrame(state, event, eventParams)
    if (!sessionId) recordConsoleEvent(state, event, eventParams)
    const session = backend.session
    if (session) {
      state.frames.handleEvent(async (frameMethod, frameParams, frameSessionId) => await backend.backend.request('executeCdp', {
        target: { tabId: Number(source.tabId), ...(frameSessionId ? { sessionId: frameSessionId } : {}) },
        method: frameMethod,
        commandParams: frameParams,
        passive: true,
        ...session
      }), event, eventParams)
    }
    for (const listener of [...state.listeners]) listener(event, eventParams, sessionId)
  }
}

function trackMainFrame(state: EngineTabState, method: string, params: Record<string, unknown>): void {
  if (method === 'Page.frameNavigated') {
    const frame = params.frame as { id?: unknown; parentId?: unknown; url?: unknown } | undefined
    if (!frame || frame.parentId) return
    if (typeof frame.id === 'string') state.mainFrameId = frame.id
    if (typeof frame.url === 'string') state.url = frame.url
  } else if (method === 'Page.navigatedWithinDocument') {
    if ((state.mainFrameId === null || params.frameId === state.mainFrameId) && typeof params.url === 'string') state.url = params.url
  }
}

function positiveInteger(value: unknown): number | null {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null
}

function commandTabId(params: Record<string, unknown>): number {
  const id = positiveInteger(params.tab_id)
  if (!id) throw BrowserUseBackendError.invalidArgument('Browser command requires a positive integer tab_id.')
  return id
}

function commandTimeoutMs(params: Record<string, unknown>, defaultMs: number): number {
  const numeric = Number(params.timeoutMs ?? params.timeout_ms)
  const requested = Number.isFinite(numeric) && numeric > 0 ? numeric : defaultMs
  return Math.max(1, Math.min(Math.floor(requested), MAX_COMMAND_TIMEOUT_MS))
}

function withTimeout<T>(pending: Promise<T>, timeoutMs: number, type: string, params: Record<string, unknown>): Promise<T> {
  pending.catch(() => {})
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      const tabId = positiveInteger(params.tab_id)
      reject(BrowserUseBackendError.commandTimeout(`Browser backend command ${OPERATION} timed out after ${timeoutMs}ms.`, {
        operation: OPERATION,
        commandType: type,
        ...(tabId ? { tabId: String(tabId) } : {})
      }))
    }, timeoutMs)
    pending.then(
      (value) => { clearTimeout(timeout); resolve(value) },
      (error) => { clearTimeout(timeout); reject(error) }
    )
  })
}

function normalizeError(error: unknown): BrowserUseBackendError {
  if (error instanceof BrowserUseBackendError) return error
  return new BrowserUseBackendError(error instanceof Error ? error.message : String(error))
}
