import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import {
  BrowserUseBackendError,
  BrowserUseBackendServer,
  type BrowserUseBackendCommandContext,
  type BrowserUseBackendRequestHandler
} from './browserUseBackendServer'
import { viewerBrowserManager } from './viewerBrowser'
import type { BrowserUseViewerHost } from './browserUseViewerHost'
import { browserUseElicitationResponse } from './browserUseElicitation'
import { observeBrowserUseTab } from './browserUseTabObservation'
import { assertBrowserPageNavigation } from './browserSessionPolicy'
import { BrowserScreenshot, type BrowserScreenshotContext } from './browserScreenshot'
import { BrowserTabLifecycle, readBrowserTurnNotification } from './browserTabLifecycle'
import { FRAME_AUTO_ATTACH } from './browserEngine/frames'
import { withAutomationInput } from './browserAutomationInput'
import { carriesRawHeaders, refusesCdpCommand } from './browserCdpPolicy'
import { browserFocusIsolation } from './browserFocusIsolation'
import { BrowserUseViewports, normalizeViewportSize, type ViewportSize } from './browserUseViewport'
import { IAB_BACKEND_PROFILE } from './browserUseBackendProfile'
import { isBrowserUseUrlAllowed as isBrowserUseUrlAllowedByPolicy } from './browserUsePolicy'
import {
  appendOperationDiagnostics,
  recordActiveOperation,
  runBrowserOperation,
  type BrowserUseOperationTrace
} from './browserUseOperations'
import {
  BROWSER_USE_MAX_RESULT_BYTES,
  backendCommandTimeoutMs,
  queueBackendTabCommand,
  runBackendCommand,
  type BackendPendingCommand
} from './browserUseBackendCommands'
import {
  objectParam,
  parseBackendFinalizeKeep,
  positiveIntegerParam,
  stringParam,
  type BrowserFinalizeKeepStatus
} from './browserUseBackendParams'
import {
  chromiumErrorPageFailure,
  isDuplicateNavigationFailure,
  navigationFailureData,
  navigationFailureError,
  navigationFailureFromFailLoad,
  type BrowserUseNavigationFailure
} from './browserUseNavigationFailures'
import { BrowserUseNavigationApprovals, type BrowserUsePolicyHost } from './browserUseNavigationApprovals'
import {
  BROWSER_USE_OPEN_CHANNEL,
  type BrowserUseApprovalResponsePayload,
  type BrowserUseClosePayload,
  type BrowserUseOpenPayload
} from '../shared/viewer/types'

const BROWSER_USE_CLOSE_CHANNEL = 'viewer:browser:close'
const BROWSER_USE_OPERATION_TIMEOUT_MS = 10_000
const BROWSER_USE_NAVIGATION_TIMEOUT_MS = 30_000
const BROWSER_USE_BLANK_TAB_READY_TIMEOUT_MS = 5_000
const BROWSER_USE_HISTORY_LOAD_TIMEOUT_MS = 30_000
const BROWSER_USE_INPUT_METHODS = new Set(['Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText'])

export interface BrowserUseImageResult {
  mediaType: string
  dataBase64: string
}

interface BrowserUseTabRuntime {
  id: string
  owner: BrowserWindow
  adopted?: boolean
  userOwned?: boolean
  disposeListeners?: () => void
  keptStatus?: BrowserFinalizeKeepStatus
  closed?: boolean
  exposedToRenderer?: boolean
  presentedInRenderer?: boolean
  cdpAttached?: boolean
  targetSessions: Map<string, string>
  backendQueue?: Promise<void>
  debuggerMessageHandler?: (...args: unknown[]) => void
  debuggerDetachHandler?: (...args: unknown[]) => void
  webContentsFailLoadHandler?: (...args: unknown[]) => void
  lastNavigationFailure?: BrowserUseNavigationFailure
}

interface BrowserUseCreateTabOptions {
  exposeToRenderer?: boolean
  visible?: boolean
  purpose?: 'normal' | 'temporary-content'
}

interface BrowserSessionMetadata {
  protocolVersion?: number
  sessionId?: string
  threadId?: string
  turnId?: string
  evaluationId?: string
  backendId?: string
  isSubagent?: boolean
}

interface BrowserUseThreadRuntime {
  threadId: string
  lifecycle: BrowserTabLifecycle
  owner: BrowserWindow
  workspacePath: string
  projectKey?: string
  sessionName?: string
  display?: (imageLike: unknown) => Promise<void>
  tabs: Map<string, BrowserUseTabRuntime>
  selectedTabId: string | null
  logs: string[]
  images: BrowserUseImageResult[]
  hasFocusedFirstTab: boolean
  activeEvaluationId?: string
  activeAbortSignal?: AbortSignal
  runTitle?: string
  labelledTabs: Set<BrowserUseTabRuntime>
  browserSession?: BrowserSessionMetadata
  backendTabIds: Map<string, number>
  backendTabs: Map<number, BrowserUseTabRuntime>
  recentUserBackendTabIds: Set<number>
  pendingBackendCommands: Map<unknown, BackendPendingCommand>
  activeOperation?: BrowserUseOperationTrace
  operationHistory: BrowserUseOperationTrace[]
  pendingViewport?: ViewportSize
  browserVisible: boolean
  isSubagent: boolean
}

interface BrowserUseOperationTimeouts {
  operationMs?: number
  navigationMs?: number
  blankTabReadyMs?: number
}

export function normalizeBrowserUseUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return null
  if (trimmed === 'about:blank') return trimmed
  const looksLikeLocalHost =
    /^(localhost|127\.0\.0\.1|\[?::1\]?)(:\d+)?(\/|$)/i.test(trimmed)
  const withScheme = looksLikeLocalHost
    ? `http://${trimmed}`
    : /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
      ? trimmed
      : `https://${trimmed}`
  try {
    return new URL(withScheme).toString()
  } catch {
    return null
  }
}

export function isBrowserUseUrlAllowed(url: string): boolean {
  return isBrowserUseUrlAllowedByPolicy(url)
}

function imageFromDataUrl(dataUrl: string): BrowserUseImageResult | null {
  const match = /^data:([^;,]+);base64,(.*)$/i.exec(dataUrl)
  if (!match) return null
  return { mediaType: match[1], dataBase64: match[2] }
}

function sanitizeThreadId(threadId: string): string {
  return threadId.replace(/[^a-zA-Z0-9_-]/g, '_')
}

export class BrowserUseManager implements BrowserUseBackendRequestHandler {
  private readonly screenshots = new BrowserScreenshot()
  private readonly runtimes = new Map<string, BrowserUseThreadRuntime>()
  private readonly runtimesBySessionId = new Map<string, BrowserUseThreadRuntime>()
  private readonly approvals = new BrowserUseNavigationApprovals()
  private readonly closedTabIdsByOwner = new WeakMap<BrowserWindow, Set<string>>()
  private readonly viewports = new BrowserUseViewports<BrowserUseTabRuntime>({
    send: async (tab, method, params) => {
      this.attachDebugger(tab)
      return await this.webContentsFor(tab.owner, tab.id).debugger.sendCommand(method, params)
    },
    present: (tab, viewport) => this.viewerHost.setViewport(tab.owner, { tabId: tab.id, viewport })
  })
  private readonly backendServer = new BrowserUseBackendServer({
    handleBrowserUseBackendRequest: (method, params, context) =>
      this.handleBrowserUseBackendRequest(method, params, context)
  })
  private nextBackendTabId = 1

  constructor(
    private readonly viewerHost: BrowserUseViewerHost = viewerBrowserManager,
    private readonly timeouts: BrowserUseOperationTimeouts = {}
  ) {}

  private operationTimeoutMs(): number {
    return this.timeouts.operationMs ?? BROWSER_USE_OPERATION_TIMEOUT_MS
  }

  private navigationTimeoutMs(): number {
    return this.timeouts.navigationMs ?? BROWSER_USE_NAVIGATION_TIMEOUT_MS
  }

  private blankTabReadyTimeoutMs(): number {
    return this.timeouts.blankTabReadyMs ?? BROWSER_USE_BLANK_TAB_READY_TIMEOUT_MS
  }

  setPolicyHost(host: BrowserUsePolicyHost): void {
    this.approvals.setPolicyHost(host)
  }

  handleApprovalResponse(payload: BrowserUseApprovalResponsePayload, ownerId: number): boolean {
    return this.approvals.handleResponse(payload, ownerId)
  }

  private async ensureNavigationAllowed(owner: BrowserWindow, runtime: BrowserUseThreadRuntime, tabId: string, url: string): Promise<void> {
    await this.approvals.ensureAllowed(owner, { threadId: runtime.threadId, tabId, url, sessionName: runtime.sessionName })
  }

  async prepareNodeRepl(owner: BrowserWindow, params: {
    threadId: string
    workspacePath?: string
    projectKey?: string
    evaluationId?: string
    title?: string
    signal?: AbortSignal
    browserSession?: BrowserSessionMetadata
  }): Promise<{
    display: (imageLike: unknown) => Promise<void>
    collect: () => { images: BrowserUseImageResult[]; logs: string[] }
    finish: () => void
  }> {
    await this.backendServer.ensureStarted()
    const runtime = this.getOrCreateRuntime(owner, params.threadId, params.workspacePath)
    runtime.projectKey = params.projectKey
    runtime.owner = owner
    runtime.logs = []
    runtime.images = []
    runtime.operationHistory = []
    runtime.activeOperation = undefined
    runtime.activeEvaluationId = params.evaluationId
    runtime.activeAbortSignal = params.signal
    this.clearRunLabels(runtime)
    runtime.runTitle = params.title?.trim().replace(/\s+/g, ' ') || undefined
    if (params.browserSession?.isSubagent === true) runtime.isSubagent = true
    runtime.browserSession = {
      ...(params.browserSession ?? {}),
      sessionId: params.browserSession?.sessionId ?? params.threadId,
      turnId: params.browserSession?.turnId ?? params.evaluationId,
      evaluationId: params.browserSession?.evaluationId ?? params.evaluationId,
      backendId: IAB_BACKEND_PROFILE.id,
      ...(runtime.isSubagent ? { isSubagent: true } : {})
    }
    const sessionId = runtime.browserSession.sessionId
    if (sessionId) this.runtimesBySessionId.set(sessionId, runtime)
    return {
      display: runtime.display!,
      collect: () => ({
        images: [...runtime.images],
        logs: [...runtime.logs]
      }),
      finish: () => this.clearRunLabels(runtime)
    }
  }

  private clearRunLabels(runtime: BrowserUseThreadRuntime): void {
    const label = runtime.runTitle
    runtime.runTitle = undefined
    if (label) {
      for (const tab of runtime.labelledTabs) this.viewerHost.clearCursorLabel(tab.owner, { tabId: tab.id, label })
    }
    runtime.labelledTabs.clear()
  }

  abortEvaluation(threadId: string, evaluationId?: string): { ok: boolean } {
    const runtime = this.runtimes.get(threadId)
    if (!runtime) return { ok: false }
    if (evaluationId && runtime.activeEvaluationId && runtime.activeEvaluationId !== evaluationId) {
      return { ok: false }
    }
    runtime.activeEvaluationId = undefined
    runtime.activeAbortSignal = undefined
    recordActiveOperation(runtime, 'cancelled')
    runtime.activeOperation = undefined
    appendOperationDiagnostics(runtime, 'Browser evaluation aborted.')
    for (const [key, pending] of runtime.pendingBackendCommands) {
      if (!evaluationId || !pending.evaluationId || pending.evaluationId === evaluationId) {
        pending.abortController.abort()
        runtime.pendingBackendCommands.delete(key)
      }
    }
    for (const tab of runtime.tabs.values()) {
      try {
        this.webContentsFor(tab.owner, tab.id).stop()
      } catch {}
      this.setAutomationState(runtime, tab, false)
    }
    return { ok: true }
  }

  isSubagentThread(threadId: string): boolean {
    return this.runtimes.get(threadId)?.isSubagent === true
  }

  handleTurnNotification(method: string, params: unknown, workspacePath?: string): ReturnType<typeof readBrowserTurnNotification> {
    const turn = readBrowserTurnNotification(method, params)
    if (!turn) return
    const runtime = this.runtimes.get(turn.threadId)
    if (!runtime) return turn
    if (workspacePath && runtime.workspacePath && workspacePath !== runtime.workspacePath) return
    if (!turn.terminal) {
      runtime.lifecycle.beginTurn(turn.turnId)
    } else if (runtime.isSubagent) {
      runtime.pendingViewport = undefined
      this.reset(runtime.threadId, { preserveTabs: false })
    } else {
      runtime.pendingViewport = undefined
      runtime.lifecycle.finishTurn(turn.turnId, runtime.tabs.values(), this.lifecycleEffects(runtime))
    }
    return turn
  }

  private lifecycleEffects(runtime: BrowserUseThreadRuntime) {
    return {
      release: (tab: BrowserUseTabRuntime, status?: BrowserFinalizeKeepStatus) => this.releaseTab(runtime, tab, status),
      retain: (tab: BrowserUseTabRuntime, status: BrowserFinalizeKeepStatus) => {
        this.detachDebugger(tab)
        this.setAutomationState(runtime, tab, false, status)
      },
      close: (tab: BrowserUseTabRuntime) => this.closeTab(tab)
    }
  }

  reset(threadId: string, options?: { preserveTabs?: boolean }): { ok: boolean } {
    const runtime = this.runtimes.get(threadId)
    if (!runtime) return { ok: false }
    for (const tab of [...runtime.tabs.values()]) {
      this.detachDebugger(tab)
      if (options?.preserveTabs || tab.adopted || tab.userOwned) {
        this.releaseTab(runtime, tab)
      } else {
        this.closeTab(tab)
      }
    }
    runtime.backendTabIds.clear()
    runtime.backendTabs.clear()
    runtime.recentUserBackendTabIds.clear()
    runtime.pendingBackendCommands.clear()
    this.runtimes.delete(threadId)
    if (runtime.browserSession?.sessionId) {
      this.runtimesBySessionId.delete(runtime.browserSession.sessionId)
    }
    return { ok: true }
  }

  private getOrCreateRuntime(
    owner: BrowserWindow,
    threadId: string,
    workspacePath?: string
  ): BrowserUseThreadRuntime {
    const existing = this.runtimes.get(threadId)
    if (existing) return existing

    const resolvedWorkspace = workspacePath || ''
    const runtime: BrowserUseThreadRuntime = {
      threadId,
      lifecycle: new BrowserTabLifecycle(),
      owner,
      workspacePath: resolvedWorkspace,
      tabs: new Map<string, BrowserUseTabRuntime>(),
      selectedTabId: null,
      logs: [],
      images: [],
      hasFocusedFirstTab: false,
      backendTabIds: new Map<string, number>(),
      backendTabs: new Map<number, BrowserUseTabRuntime>(),
      recentUserBackendTabIds: new Set<number>(),
      pendingBackendCommands: new Map<unknown, BackendPendingCommand>(),
      operationHistory: [],
      labelledTabs: new Set<BrowserUseTabRuntime>(),
      browserVisible: false,
      isSubagent: false
    }

    const display = async (imageLike: unknown): Promise<void> => {
      if (typeof imageLike === 'string') {
        const image = imageFromDataUrl(imageLike)
        if (image) runtime.images.push(image)
        return
      }
      if (imageLike && typeof imageLike === 'object') {
        const obj = imageLike as Partial<BrowserUseImageResult> & { mimeType?: string }
        const dataBase64 = typeof obj.dataBase64 === 'string' ? obj.dataBase64 : ''
        if (dataBase64) {
          runtime.images.push({
            mediaType: obj.mediaType ?? obj.mimeType ?? 'image/png',
            dataBase64
          })
        }
      }
    }

    runtime.display = display

    this.runtimes.set(threadId, runtime)
    return runtime
  }

  async handleBrowserUseBackendRequest(
    method: string,
    params: Record<string, unknown>,
    context?: BrowserUseBackendCommandContext
  ): Promise<unknown> {
    if (method === 'ping') return 'pong'
    const runtime = this.runtimeForBackendParams(params)
    const turnId = typeof params.turn_id === 'string' ? params.turn_id : runtime.browserSession?.turnId
    if (turnId) runtime.lifecycle.recordUse(turnId)
    const timeoutMs = backendCommandTimeoutMs(params, this.operationTimeoutMs())
    const timeoutData = () => this.backendCommandTimeoutData(runtime, method, params)
    return await runBackendCommand(runtime, method, params, context ?? this.standaloneBackendContext(method), { timeoutMs, timeoutData }, async (signal) => {
      switch (method) {
        case 'getInfo':
          return this.backendInfo(runtime)
        case 'getTabs':
          return this.backendTabList(runtime)
        case 'getUserTabs':
          return await this.backendUserTabList(runtime)
        case 'getUserHistory':
          throw BrowserUseBackendError.unsupportedApi('browser.user.history is not supported by Desktop IAB')
        case 'claimUserTab':
          return this.backendClaimUserTab(runtime, params)
        case 'createTab':
          return await this.backendCreateTab(runtime, params)
        case 'finalizeTabs':
          return await this.backendFinalizeTabs(runtime, params)
        case 'nameSession':
          return this.backendNameSession(runtime, params)
        case 'attach':
          return await this.backendAttach(runtime, params)
        case 'detach':
          return this.backendDetach(runtime, params)
        case 'executeCdp':
          return await this.backendExecuteCdp(runtime, params, signal)
        case 'moveMouse':
          return await this.backendMoveMouse(runtime, params)
        case 'attachTarget':
          return await this.backendAttachTarget(runtime, params, signal)
        case 'detachTarget':
          return await this.backendDetachTarget(runtime, params, signal)
        case 'executeUnhandledCommand':
          return await this.backendExecuteUnhandledCommand(runtime, params, signal)
        default:
          throw BrowserUseBackendError.methodNotFound(method)
      }
    })
  }

  async closeBackendForTests(): Promise<void> {
    await this.backendServer.close()
  }

  private standaloneBackendContext(method: string): BrowserUseBackendCommandContext {
    const abortController = new AbortController()
    return {
      requestId: Symbol(method),
      hasResponse: true,
      signal: abortController.signal,
      cancel: () => abortController.abort()
    }
  }

  async handleBrowserUseElicitation(threadId: string, request: unknown): Promise<Record<string, unknown>> {
    return browserUseElicitationResponse(threadId, request)
  }

  private backendCommandTimeoutData(
    runtime: BrowserUseThreadRuntime,
    operation: string,
    params: Record<string, unknown>
  ): Record<string, unknown> {
    const data: Record<string, unknown> = { operation }
    const commandType = stringParam(params, 'type')
    const cdpMethod = stringParam(params, 'method')
    if (commandType) data.commandType = commandType
    if (cdpMethod) data.cdpMethod = cdpMethod
    const target = objectParam(params, 'target')
    const tabId = positiveIntegerParam(params, 'tab_id') ??
      positiveIntegerParam(params, 'tabId') ??
      positiveIntegerParam(target ?? {}, 'tab_id') ??
      positiveIntegerParam(target ?? {}, 'tabId')
    if (tabId) {
      data.tabId = String(tabId)
      const tab = runtime.backendTabs.get(tabId)
      if (tab) data.url = this.operationUrl(tab)
    }
    return data
  }

  private runtimeForBackendParams(params: Record<string, unknown>): BrowserUseThreadRuntime {
    const sessionId = stringParam(params, 'session_id') ?? stringParam(params, 'sessionId')
    const turnId = stringParam(params, 'turn_id') ?? stringParam(params, 'turnId')
    if (!sessionId) {
      throw new BrowserUseBackendError('SessionMetadataMissing: missing session_id.', -32002)
    }
    if (!turnId) {
      throw new BrowserUseBackendError('SessionMetadataMissing: missing turn_id.', -32002)
    }
    const runtime = this.runtimesBySessionId.get(sessionId)
    if (!runtime) {
      throw new BrowserUseBackendError(`SessionMetadataMissing: no active ${IAB_BACKEND_PROFILE.name} runtime for session.`, -32002)
    }
    return runtime
  }

  private backendInfo(runtime: BrowserUseThreadRuntime): Record<string, unknown> {
    return {
      id: IAB_BACKEND_PROFILE.id,
      name: IAB_BACKEND_PROFILE.name,
      type: IAB_BACKEND_PROFILE.id,
      protocolVersion: 2,
      supportsCommandCancel: true,
      supportsTypedFinalize: true,
      supportsCaptureSurfaceScreenshots: true,
      maxBrowserResultBytes: BROWSER_USE_MAX_RESULT_BYTES,
      capabilities: {
        browser: IAB_BACKEND_PROFILE.browserCapabilities
          .filter((capability) => !runtime.isSubagent || capability.id !== 'visibility')
          .map((capability) => ({ ...capability })),
        tab: IAB_BACKEND_PROFILE.tabCapabilities.map((capability) => ({ ...capability })),
        docs: {
          supported: [
            'tabs',
            'browserCapabilities',
            'basicNavigation',
            'cdp',
            'playwrightCommonSubset',
            'domCua',
            'pageAssets',
            'webmcp'
          ],
          unsupported: [...IAB_BACKEND_PROFILE.unsupportedDocs],
          notes: [...IAB_BACKEND_PROFILE.notes]
        }
      },
      metadata: {
        dotcraftSessionId: runtime.browserSession?.sessionId ?? runtime.threadId
      },
      tabCount: runtime.tabs.size
    }
  }

  private backendTabList(runtime: BrowserUseThreadRuntime): Record<string, unknown>[] {
    return this.modelFacingTabs(runtime).map((tab) => this.backendTabSnapshot(runtime, tab))
  }

  private modelFacingTabs(runtime: BrowserUseThreadRuntime): BrowserUseTabRuntime[] {
    return [...runtime.tabs.values()].filter((tab) => tab.exposedToRenderer !== false)
  }

  private async backendUserTabList(runtime: BrowserUseThreadRuntime): Promise<Record<string, unknown>[]> {
    const candidates = this.viewerHost.listAutomationTargetTabs(runtime.owner, runtime.threadId, runtime.projectKey)
    for (const page of candidates) {
      if (!runtime.tabs.has(page.tabId)) this.registerTab(runtime.owner, runtime, page.tabId, true)
    }
    const tabs = this.modelFacingTabs(runtime).map((tab): Record<string, unknown> => ({ ...this.backendTabSnapshot(runtime, tab), mentionId: tab.id }))
    runtime.recentUserBackendTabIds = new Set(tabs.map((tab) => Number(tab.id)).filter((id) => Number.isInteger(id)))
    return tabs
  }

  private async backendClaimUserTab(runtime: BrowserUseThreadRuntime, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const tab = this.backendTabForParams(runtime, params)
    const backendTabId = this.backendTabIdFor(runtime, tab)
    if (runtime.recentUserBackendTabIds.size > 0 && !runtime.recentUserBackendTabIds.has(backendTabId)) {
      throw new Error('Cannot claim browser tab: pass a tab id from the current session latest getUserTabs result.')
    }
    this.setAutomationState(runtime, tab, true, 'claim')
    try {
      if (!this.viewerHost.getTabWebContents(tab.owner, tab.id)) await this.viewerHost.ensureTabWebContents(tab.owner, tab.id)
      this.observeTab(runtime, tab, this.webContentsFor(tab.owner, tab.id))
    } catch (error) {
      this.setAutomationState(runtime, tab, false)
      throw error
    }
    tab.adopted = true
    runtime.selectedTabId = tab.id
    this.applyPendingViewport(runtime, tab)
    return this.backendTabSnapshot(runtime, tab)
  }

  private async backendCreateTab(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const initialUrl = stringParam(params, 'url')
    if (params.hidden === true) {
      const tab = await this.createTab(runtime.owner, runtime, initialUrl, {
        exposeToRenderer: false,
        visible: false,
        purpose: 'temporary-content'
      })
      return this.backendTabSnapshot(runtime, tab)
    }
    const tab = await this.createTab(runtime.owner, runtime, initialUrl)
    runtime.selectedTabId = tab.id
    return this.backendTabSnapshot(runtime, tab)
  }

  private async backendFinalizeTabs(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const backendKeep = parseBackendFinalizeKeep(params.keep)
    const ids = new Map([...runtime.tabs.values()].map((tab) => [tab.id, this.backendTabIdFor(runtime, tab)]))
    const keep = new Map<string, BrowserFinalizeKeepStatus>()
    for (const [id, backendId] of ids) {
      const status = backendKeep.get(backendId)
      if (status) keep.set(id, status)
    }
    const result = runtime.lifecycle.finalize(runtime.tabs.values(), keep, this.lifecycleEffects(runtime))
    return {
      ok: true,
      kept: result.kept.map((id) => ids.get(id)!),
      closed: result.closed.map((id) => ids.get(id)!),
      released: result.released.map((id) => ids.get(id)!)
    }
  }

  private backendNameSession(runtime: BrowserUseThreadRuntime, params: Record<string, unknown>): Record<string, unknown> {
    runtime.sessionName = String(params.name ?? '').trim()
    for (const tab of runtime.tabs.values()) {
      this.setAutomationState(runtime, tab, true, 'session')
    }
    return { ok: true, name: runtime.sessionName }
  }

  private async backendAttach(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const tab = this.backendTabForParams(runtime, params)
    await this.ensureDebuggerAttached(tab)
    return { ok: true, tabId: this.backendTabIdFor(runtime, tab) }
  }

  private backendDetach(runtime: BrowserUseThreadRuntime, params: Record<string, unknown>): Record<string, unknown> {
    const tab = this.backendTabForParams(runtime, params)
    this.detachDebugger(tab)
    return { ok: true, tabId: this.backendTabIdFor(runtime, tab) }
  }

  private async backendAttachTarget(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const tab = this.backendTabForParams(runtime, params)
    const targetId = stringParam(params, 'targetId') ?? stringParam(params, 'target_id')
    if (!targetId) throw BrowserUseBackendError.unsupportedApi('attachTarget without targetId')
    return await queueBackendTabCommand(tab, async () => {
      try {
        const result = await this.cdpCommand<{ sessionId?: string }>(tab, 'Target.attachToTarget', {
          targetId,
          flatten: true
        })
        if (!result.sessionId) throw BrowserUseBackendError.unsupportedApi(`attachTarget(${targetId})`)
        tab.targetSessions.set(targetId, result.sessionId)
        return { ok: true, sessionId: result.sessionId }
      } catch (error) {
        if (error instanceof BrowserUseBackendError) throw error
        throw BrowserUseBackendError.unsupportedApi(`attachTarget(${targetId})`)
      }
    }, signal)
  }

  private async backendDetachTarget(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const tab = this.backendTabForParams(runtime, params)
    const targetId = stringParam(params, 'targetId') ?? stringParam(params, 'target_id')
    if (!targetId) return { ok: true }
    const sessionId = tab.targetSessions.get(targetId)
    if (!sessionId) return { ok: true }
    return await queueBackendTabCommand(tab, async () => {
      await this.cdpCommand(tab, 'Target.detachFromTarget', { sessionId })
      tab.targetSessions.delete(targetId)
      return { ok: true }
    }, signal)
  }

  private async backendExecuteCdp(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    const method = stringParam(params, 'method')
    if (!method) throw BrowserUseBackendError.invalidArgument('executeCdp requires a method.')
    const target = objectParam(params, 'target')
    const tab = this.backendTabForTarget(runtime, target ?? params)
    const commandParams = objectParam(params, 'commandParams') ?? objectParam(params, 'params') ?? {}
    const sessionId = this.backendTargetSessionId(tab, target)
    if (refusesCdpCommand(method) || (method.startsWith('Input.') && !BROWSER_USE_INPUT_METHODS.has(method))) {
      throw BrowserUseBackendError.unsupportedApi(method)
    }
    if (params.passive !== true) this.markAutomation(tab, method)
    return await queueBackendTabCommand(tab, async () => {
      try {
        if (method.startsWith('Input.')) {
          await this.cdpCommand(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId, signal)
        }
        if (method === 'Page.navigate') {
          return await this.backendCdpNavigate(runtime, tab, commandParams, sessionId)
        }
        if (method === 'Page.reload') {
          this.clearNavigationFailure(tab)
        }
        if (method === 'Page.close' || method === 'Target.closeTarget') {
          this.closeTab(tab)
          return {}
        }
        return await this.cdpCommand(tab, method, commandParams, sessionId, signal)
      } catch (error) {
        if (this.isCdpNodeStaleError(method, commandParams, error)) {
          throw BrowserUseBackendError.nodeStale(
            commandParams.backendNodeId ?? commandParams.nodeId ?? commandParams.objectId ?? method
          )
        }
        throw error
      }
    }, signal)
  }

  private isCdpNodeStaleError(
    method: string,
    commandParams: Record<string, unknown>,
    error: unknown
  ): boolean {
    if (!method.startsWith('DOM.')) return false
    if (
      commandParams.backendNodeId == null &&
      commandParams.nodeId == null &&
      commandParams.objectId == null
    ) {
      return false
    }
    const message = error instanceof Error ? error.message : String(error)
    return /no node with given id|could not find node|node.*not found|cannot find context with specified id/i.test(message)
  }

  private async backendCdpNavigate(
    runtime: BrowserUseThreadRuntime,
    tab: BrowserUseTabRuntime,
    commandParams: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown> {
    const url = typeof commandParams.url === 'string' ? commandParams.url : ''
    const normalized = normalizeBrowserUseUrl(url)
    if (!normalized) throw BrowserUseBackendError.invalidArgument(`Invalid browser URL: ${url}`)
    this.clearNavigationFailure(tab)
    await this.ensureNavigationAllowed(tab.owner, runtime, tab.id, normalized)
    const result = await this.cdpCommand<{ errorText?: string }>(tab, 'Page.navigate', {
      ...commandParams,
      url: normalized
    }, sessionId)
    if (result.errorText) {
      const failure: BrowserUseNavigationFailure = {
        errorDescription: result.errorText,
        validatedURL: normalized,
        finalURL: this.operationUrl(tab),
        isMainFrame: true,
        timestamp: Date.now()
      }
      this.recordNavigationFailure(tab, failure)
      throw navigationFailureError(failure)
    }
    const chromiumFailure = chromiumErrorPageFailure(this.operationUrl(tab), normalized)
    if (chromiumFailure) {
      this.recordNavigationFailure(tab, chromiumFailure)
      throw navigationFailureError(chromiumFailure)
    }
    return result
  }

  private async backendMoveMouse(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const tab = this.backendTabForParams(runtime, params)
    const point = objectParam(params, 'point')
    const x = Number(point?.x ?? params.x)
    const y = Number(point?.y ?? params.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw BrowserUseBackendError.invalidArgument('moveMouse requires finite x and y coordinates.')
    }
    this.setAutomationState(runtime, tab, true, 'move')
    await this.viewerHost.moveMouse(tab.owner, {
      tabId: tab.id,
      x,
      y,
      waitForArrival: params.waitForArrival !== false
    })
    return { ok: true }
  }

  private async backendExecuteUnhandledCommand(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    const type = stringParam(params, 'type')
    if (!type) throw BrowserUseBackendError.invalidArgument('executeUnhandledCommand requires a type.')
    switch (type) {
      case 'tab_mark': {
        const tab = this.backendTabForParams(runtime, params)
        const status = params.status
        if (status !== 'handoff' && status !== 'deliverable') {
          throw BrowserUseBackendError.invalidArgument('tab_mark requires status handoff or deliverable.')
        }
        runtime.lifecycle.mark(tab.id, status)
        tab.keptStatus = status
        this.setAutomationState(runtime, tab, true, status)
        return { ok: true }
      }
      case 'browser_visibility_get':
        return { visible: runtime.browserVisible }
      case 'browser_visibility_set':
        return this.backendBrowserVisibilitySet(runtime, params)
      case 'browser_viewport_set':
        return await this.backendBrowserViewportSet(runtime, params)
      case 'browser_viewport_reset':
        return await this.backendBrowserViewportReset(runtime)
      case 'tab_screenshot':
        return await this.backendTabScreenshot(runtime, params, signal)
      case 'tab_state':
        return this.backendTabState(this.backendTabForCommand(runtime, params))
      case 'tab_content_export':
        throw BrowserUseBackendError.unsupportedApi('tab_content_export')
      case 'close_tab': {
        const tab = this.backendTabForCommand(runtime, params)
        this.closeTab(tab)
        return {}
      }
      case 'navigate_tab_back':
        await this.goHistory(this.backendTabForCommand(runtime, params), -1)
        return {}
      case 'navigate_tab_forward':
        await this.goHistory(this.backendTabForCommand(runtime, params), 1)
        return {}
      case 'navigate_tab_reload':
        await this.reload(this.backendTabForCommand(runtime, params))
        return {}
      default:
        throw BrowserUseBackendError.unsupportedApi(`executeUnhandledCommand(${type})`)
    }
  }

  private backendTabState(tab: BrowserUseTabRuntime): Record<string, unknown> {
    const page = this.webContentsFor(tab.owner, tab.id)
    return {
      url: page.getURL() || 'about:blank',
      title: page.getTitle() || '',
      loading: page.isLoading(),
      navigationFailure: tab.lastNavigationFailure ? navigationFailureData(tab.lastNavigationFailure) : null
    }
  }

  private async backendTabScreenshot(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const tab = this.backendTabForCommand(runtime, params)
    const clip = this.backendScreenshotClip(params)
    const image = await this.screenshot(tab, {
      fullPage: params.fullPage === true,
      ...(clip ? { clip } : {})
    }, signal)
    return { data: image.dataBase64 }
  }

  private backendScreenshotClip(params: Record<string, unknown>): Electron.Rectangle | undefined {
    const cropX = Number(params.cropX)
    const cropY = Number(params.cropY)
    const cropWidth = Number(params.cropWidth)
    const cropHeight = Number(params.cropHeight)
    if (![cropX, cropY, cropWidth, cropHeight].some(Number.isFinite)) return undefined
    if (![cropX, cropY, cropWidth, cropHeight].every(Number.isFinite)) {
      throw BrowserUseBackendError.invalidArgument('tab_screenshot crop fields must all be finite numbers.')
    }
    return {
      x: Math.max(0, cropX),
      y: Math.max(0, cropY),
      width: Math.max(1, cropWidth),
      height: Math.max(1, cropHeight)
    }
  }

  private backendBrowserVisibilitySet(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Record<string, unknown> {
    if (runtime.isSubagent) {
      throw BrowserUseBackendError.unsupportedApi('In-app browser visibility is not supported in a subagent thread.')
    }
    if (typeof params.visible !== 'boolean') {
      throw BrowserUseBackendError.invalidArgument('browser_visibility_set requires visible.')
    }
    const visible = params.visible
    runtime.browserVisible = visible
    const tabs = this.modelFacingTabs(runtime)
    const tab = tabs.find(tab => tab.id === runtime.selectedTabId) ?? tabs[0]
    if (tab) {
      if (visible) runtime.hasFocusedFirstTab = true
      this.viewerHost.requestVisibility?.(tab.owner, { tabId: tab.id, visible })
    }
    return {}
  }

  private async backendBrowserViewportSet(
    runtime: BrowserUseThreadRuntime,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    await this.setViewport(runtime, normalizeViewportSize(params.width, params.height))
    return {}
  }

  private async backendBrowserViewportReset(runtime: BrowserUseThreadRuntime): Promise<Record<string, unknown>> {
    await this.setViewport(runtime, undefined)
    return {}
  }

  private async setViewport(runtime: BrowserUseThreadRuntime, size: ViewportSize | undefined): Promise<void> {
    const controlled = this.modelFacingTabs(runtime).filter((tab) => !tab.userOwned || tab.adopted)
    const tab = controlled.find((item) => item.id === runtime.selectedTabId) ?? controlled[0]
    if (!tab) {
      runtime.pendingViewport = size
      return
    }
    await (size ? this.viewports.set(tab, size) : this.viewports.reset(tab))
  }

  private applyPendingViewport(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime): void {
    const size = runtime.pendingViewport
    if (!size) return
    runtime.pendingViewport = undefined
    this.viewports.set(tab, size).catch(() => {})
  }

  private backendTabIdFor(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime): number {
    const existing = runtime.backendTabIds.get(tab.id)
    if (existing) return existing
    const id = this.nextBackendTabId++
    runtime.backendTabIds.set(tab.id, id)
    runtime.backendTabs.set(id, tab)
    return id
  }

  private forgetBackendTab(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime): void {
    const backendId = runtime.backendTabIds.get(tab.id)
    if (backendId) runtime.backendTabs.delete(backendId)
    runtime.backendTabIds.delete(tab.id)
    runtime.recentUserBackendTabIds.delete(backendId ?? -1)
  }

  private backendTabSnapshot(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime): Record<string, unknown> {
    const id = this.backendTabIdFor(runtime, tab)
    const snapshot = this.tabSnapshot(tab)
    return {
      id,
      tabId: id,
      url: snapshot.url,
      title: snapshot.title,
      loading: snapshot.loading,
      active: runtime.selectedTabId === tab.id
    }
  }

  private backendTabForParams(runtime: BrowserUseThreadRuntime, params: Record<string, unknown>): BrowserUseTabRuntime {
    const id = positiveIntegerParam(params, 'tabId') ?? positiveIntegerParam(params, 'tab_id')
    if (!id) throw BrowserUseBackendError.invalidArgument('Browser backend command requires a positive integer tabId.')
    return this.backendTabForId(runtime, id)
  }

  private backendTabForCommand(runtime: BrowserUseThreadRuntime, params: Record<string, unknown>): BrowserUseTabRuntime {
    const id = positiveIntegerParam(params, 'tab_id') ?? positiveIntegerParam(params, 'tabId')
    if (!id) throw BrowserUseBackendError.invalidArgument('Browser command requires a positive integer tab_id.')
    return this.backendTabForId(runtime, id)
  }

  private backendTabForTarget(
    runtime: BrowserUseThreadRuntime,
    targetOrParams: Record<string, unknown> | null
  ): BrowserUseTabRuntime {
    const source = targetOrParams ?? {}
    const id = positiveIntegerParam(source, 'tabId') ??
      positiveIntegerParam(source, 'tab_id')
    if (!id) throw BrowserUseBackendError.invalidArgument('CDP target requires a positive integer tabId.')
    return this.backendTabForId(runtime, id)
  }

  private backendTabForId(runtime: BrowserUseThreadRuntime, id: number): BrowserUseTabRuntime {
    const tab = runtime.backendTabs.get(id)
    if (!tab) throw BrowserUseBackendError.tabStale(id)
    return tab
  }

  private backendTargetSessionId(
    tab: BrowserUseTabRuntime,
    target: Record<string, unknown> | null
  ): string | undefined {
    const explicit = typeof target?.sessionId === 'string' ? target.sessionId : undefined
    if (explicit) return explicit
    const targetId = typeof target?.targetId === 'string' ? target.targetId : undefined
    if (!targetId) return undefined
    const sessionId = tab.targetSessions.get(targetId)
    if (!sessionId) throw BrowserUseBackendError.unsupportedApi(`target session ${targetId}`)
    return sessionId
  }

  private emitCdpEvent(
    tab: BrowserUseTabRuntime,
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string
  ): void {
    let backendTabId: number
    try {
      backendTabId = this.backendTabIdFor(this.getRuntimeForTab(tab), tab)
    } catch {
      return
    }
    const source = sessionId ? { tabId: backendTabId, sessionId } : { tabId: backendTabId }
    this.backendServer.sendNotification('onCDPEvent', {
      source,
      method,
      params
    })
  }

  private async createTab(
    owner: BrowserWindow,
    runtime: BrowserUseThreadRuntime,
    initialUrl?: string,
    options: BrowserUseCreateTabOptions = {}
  ): Promise<BrowserUseTabRuntime> {
    const exposeToRenderer = options.exposeToRenderer !== false
    const presentInRenderer = exposeToRenderer && !runtime.isSubagent
    const visible = presentInRenderer ? (options.visible ?? runtime.browserVisible) : false
    const normalizedInitial = initialUrl ? normalizeBrowserUseUrl(initialUrl) : null
    if (initialUrl && !normalizedInitial) throw new Error(`Invalid browser URL: ${initialUrl}`)
    const id = `browser-${sanitizeThreadId(runtime.threadId)}-${randomUUID()}`
    if (normalizedInitial) {
      await this.ensureNavigationAllowed(owner, runtime, id, normalizedInitial)
    }

    await this.viewerHost.createAutomationTab(owner, {
      tabId: id,
      threadId: runtime.threadId,
      workspacePath: runtime.workspacePath || owner.getTitle(),
      ...(runtime.projectKey ? { projectKey: runtime.projectKey } : {}),
      initialUrl: 'about:blank',
      sessionUrl: normalizedInitial ?? 'about:blank',
      allowFileScheme: true,
      ...(options.purpose === 'temporary-content' || runtime.isSubagent ? { temporary: true } : {}),
      ...(runtime.sessionName ? { sessionName: runtime.sessionName } : {})
    })

    const tab = this.registerTab(owner, runtime, id, false)
    tab.exposedToRenderer = exposeToRenderer
    tab.presentedInRenderer = presentInRenderer

    if (presentInRenderer) {
      const focusMode = visible && !runtime.hasFocusedFirstTab ? 'first-open' : 'none'
      if (focusMode === 'first-open') runtime.hasFocusedFirstTab = true
      this.emitOpen(owner, {
        threadId: runtime.threadId,
        tabId: id,
        initialUrl: normalizedInitial ?? 'about:blank',
        title: runtime.sessionName?.trim() || 'Browser',
        focusMode
      })
    }

    if (exposeToRenderer) this.applyPendingViewport(runtime, tab)

    if (normalizedInitial) {
      this.markAutomation(tab, 'navigate')
      this.clearNavigationFailure(tab)
      await this.loadAutomationUrl(tab, normalizedInitial)
    } else {
      await this.loadAutomationUrl(
        tab,
        'about:blank',
        this.blankTabReadyTimeoutMs(),
        'initial blank page')
      await this.waitForScriptReady(tab, this.blankTabReadyTimeoutMs())
    }
    return tab
  }

  private emitOpen(owner: BrowserWindow, payload: BrowserUseOpenPayload): void {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) return
    const snapshot = this.viewerHost.snapshotState(owner, payload.tabId)
    owner.webContents.send(BROWSER_USE_OPEN_CHANNEL, {
      ...payload,
      ...(snapshot?.browserStorageId ? { browserStorageId: snapshot.browserStorageId } : {}),
      ...(snapshot?.projectKey ? { projectKey: snapshot.projectKey } : {})
    })
  }

  private emitClose(owner: BrowserWindow, payload: BrowserUseClosePayload): void {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) return
    owner.webContents.send(BROWSER_USE_CLOSE_CHANNEL, payload)
  }

  private tabForId(owner: BrowserWindow, tabId: string): BrowserUseTabRuntime | null {
    for (const runtime of this.runtimes.values()) {
      if (runtime.owner !== owner) continue
      const tab = runtime.tabs.get(tabId)
      if (tab) return tab
    }
    return null
  }

  private webContentsFor(owner: BrowserWindow, tabId: string): Electron.WebContents {
    if (this.closedTabIdsByOwner.get(owner)?.has(tabId)) {
      throw BrowserUseBackendError.pageClosed(tabId)
    }
    const tab = this.tabForId(owner, tabId)
    if (tab?.closed) throw BrowserUseBackendError.pageClosed(tabId)
    const wc = this.viewerHost.getTabWebContents(owner, tabId)
    if (!wc || wc.isDestroyed()) throw BrowserUseBackendError.pageClosed(tabId)
    return wc
  }

  private async ensureDebuggerAttached(tab: BrowserUseTabRuntime): Promise<void> {
    if (this.attachDebugger(tab)) this.viewports.attached(tab)
  }

  private attachDebugger(tab: BrowserUseTabRuntime): boolean {
    const wc = this.webContentsFor(tab.owner, tab.id)
    const debuggerApi = wc.debugger
    const fresh = !tab.cdpAttached || !debuggerApi.isAttached()
    if (fresh) {
      debuggerApi.attach('1.3')
      tab.cdpAttached = true
    }
    if (!tab.debuggerMessageHandler) {
      tab.debuggerMessageHandler = (...args: unknown[]) => this.handleDebuggerMessage(tab, args)
      debuggerApi.on('message', tab.debuggerMessageHandler)
    }
    if (!tab.debuggerDetachHandler) {
      tab.debuggerDetachHandler = (...args: unknown[]) => {
        tab.cdpAttached = false
        this.screenshots.reset(wc)
        tab.targetSessions.clear()
        this.emitCdpEvent(tab, 'Inspector.detached', {
          reason: this.stringFromDebuggerArgs(args) ?? 'detached'
        })
      }
      debuggerApi.on('detach', tab.debuggerDetachHandler)
    }
    if (!tab.webContentsFailLoadHandler) {
      tab.webContentsFailLoadHandler = (...args: unknown[]) => {
        const failure = navigationFailureFromFailLoad(args, this.operationUrl(tab))
        if (failure) this.recordNavigationFailure(tab, failure)
      }
      wc.on('did-fail-load', tab.webContentsFailLoadHandler)
    }
    if (fresh) debuggerApi.sendCommand('Target.setAutoAttach', FRAME_AUTO_ATTACH).catch(() => {})
    return fresh
  }

  private detachDebugger(tab: BrowserUseTabRuntime): void {
    if (tab.cdpAttached) this.emitCdpEvent(tab, 'Inspector.detached', { reason: 'detached' })
    try {
      const wc = this.webContentsFor(tab.owner, tab.id)
      this.screenshots.reset(wc)
      const debuggerApi = wc.debugger
      if (tab.debuggerMessageHandler) {
        debuggerApi.off('message', tab.debuggerMessageHandler)
      }
      if (tab.debuggerDetachHandler) {
        debuggerApi.off('detach', tab.debuggerDetachHandler)
      }
      if (tab.webContentsFailLoadHandler) {
        wc.off('did-fail-load', tab.webContentsFailLoadHandler)
      }
      if (debuggerApi.isAttached()) debuggerApi.detach()
    } catch {} finally {
      tab.cdpAttached = false
      tab.debuggerMessageHandler = undefined
      tab.debuggerDetachHandler = undefined
      tab.webContentsFailLoadHandler = undefined
      tab.targetSessions.clear()
    }
  }

  private handleDebuggerMessage(tab: BrowserUseTabRuntime, args: unknown[]): void {
    const eventOffset = typeof args[1] === 'string' ? 1 : 0
    const rawMethod = args[eventOffset]
    const method = typeof rawMethod === 'string' ? rawMethod : ''
    if (!method) return
    const rawParams = args[eventOffset + 1]
    const params = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
      ? rawParams as Record<string, unknown>
      : {}
    const rawSessionId = args[eventOffset + 2]
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId : undefined
    if (method === 'Target.detachedFromTarget') {
      const targetId = typeof params.targetId === 'string' ? params.targetId : undefined
      if (targetId) tab.targetSessions.delete(targetId)
    }
    const wc = this.webContentsFor(tab.owner, tab.id)
    if (carriesRawHeaders(method) || this.screenshots.consumesEvent(wc, method, params, sessionId)) return
    this.emitCdpEvent(tab, method, params, sessionId)
  }

  private stringFromDebuggerArgs(args: unknown[]): string | undefined {
    for (const value of args) {
      if (typeof value === 'string' && value.trim()) return value
    }
    return undefined
  }

  private async cdpCommand<T = unknown>(
    tab: BrowserUseTabRuntime,
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    signal?: AbortSignal
  ): Promise<T> {
    await this.ensureDebuggerAttached(tab)
    await this.viewports.settled(tab)
    const wc = this.webContentsFor(tab.owner, tab.id)
    if (wc.hostWebContents) browserFocusIsolation.arm(wc)
    if (method === 'Page.navigate') {
      const url = typeof params?.url === 'string' ? params.url : ''
      params = { ...params, url: assertBrowserPageNavigation(wc, url) }
    }
    const send = async () => await (sessionId
      ? wc.debugger.sendCommand(method, params, sessionId)
      : wc.debugger.sendCommand(method, params)) as T
    if (!sessionId && method === 'Page.captureScreenshot') {
      return await this.screenshots.captureCdp(this.screenshotContext(tab, signal), params ?? {}) as T
    }
    if (!sessionId && (method === 'Page.startScreencast' || method === 'Page.stopScreencast')) {
      return await this.screenshots.rawScreencast(this.screenshotContext(tab, signal), method, send)
    }
    return method.startsWith('Input.') ? await withAutomationInput(wc, send) : await send()
  }

  private operationUrl(tab: BrowserUseTabRuntime): string {
    try {
      return this.webContentsFor(tab.owner, tab.id).getURL() || 'about:blank'
    } catch {
      return 'unknown'
    }
  }

  private clearNavigationFailure(tab: BrowserUseTabRuntime): void {
    tab.lastNavigationFailure = undefined
  }

  private recordNavigationFailure(tab: BrowserUseTabRuntime, failure: BrowserUseNavigationFailure): void {
    const duplicate = isDuplicateNavigationFailure(tab.lastNavigationFailure, failure)
    tab.lastNavigationFailure = failure
    if (duplicate) return
    this.emitCdpEvent(tab, 'Page.navigationBlocked', navigationFailureData(failure))
  }

  private throwIfNavigationFailed(tab: BrowserUseTabRuntime): void {
    if (tab.lastNavigationFailure) {
      throw navigationFailureError(tab.lastNavigationFailure)
    }
    const chromiumFailure = chromiumErrorPageFailure(this.operationUrl(tab))
    if (chromiumFailure) {
      this.recordNavigationFailure(tab, chromiumFailure)
      throw navigationFailureError(chromiumFailure)
    }
  }

  private async withBrowserOperation<T>(
    tab: BrowserUseTabRuntime,
    operation: string,
    run: () => Promise<T> | T,
    timeoutMs?: number
  ): Promise<T> {
    return await runBrowserOperation(this.getRuntimeForTab(tab), { id: tab.id, url: () => this.operationUrl(tab) },
      operation, run, timeoutMs ?? this.operationTimeoutMs())
  }

  private async loadAutomationUrl(
    tab: BrowserUseTabRuntime,
    url: string,
    timeoutMs = this.navigationTimeoutMs(),
    operation = 'navigate'
  ): Promise<void> {
    try {
      await this.withBrowserOperation(
        tab,
        operation,
        () => this.viewerHost.loadAutomationUrl(tab.owner, { tabId: tab.id, url }),
        timeoutMs)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.startsWith('NavigationFailed:')) {
        const failure = tab.lastNavigationFailure ?? {
          errorDescription: message.replace(/^NavigationFailed:\s*/, '') || 'Navigation failed',
          validatedURL: url,
          finalURL: this.operationUrl(tab),
          isMainFrame: true,
          timestamp: Date.now()
        }
        this.recordNavigationFailure(tab, failure)
        throw navigationFailureError(failure)
      }
      throw error
    }
    const chromiumFailure = chromiumErrorPageFailure(this.operationUrl(tab), url)
    if (chromiumFailure) {
      this.recordNavigationFailure(tab, chromiumFailure)
      throw navigationFailureError(chromiumFailure)
    }
  }

  private async waitForScriptReady(
    tab: BrowserUseTabRuntime,
    timeoutMs = this.blankTabReadyTimeoutMs()
  ): Promise<void> {
    const wc = this.webContentsFor(tab.owner, tab.id)
    if (!wc.isLoading() && wc.getURL()) return
    await this.withBrowserOperation(tab, 'wait for script-ready document', () => new Promise<void>((resolve) => {
      const done = () => {
        cleanup()
        resolve()
      }
      const cleanup = () => {
        wc.off('dom-ready', done)
        wc.off('did-finish-load', done)
        wc.off('did-stop-loading', done)
      }
      wc.once('dom-ready', done)
      wc.once('did-finish-load', done)
      wc.once('did-stop-loading', done)
    }), timeoutMs)
  }

  private registerTab(
    owner: BrowserWindow,
    runtime: BrowserUseThreadRuntime,
    id: string,
    userOwned: boolean
  ): BrowserUseTabRuntime {
    const existing = runtime.tabs.get(id)
    if (existing) {
      if (userOwned) {
        existing.userOwned = true
        existing.exposedToRenderer = true
        existing.presentedInRenderer = true
      }
      return existing
    }
    const wc = this.viewerHost.getTabWebContents(owner, id)
    this.closedTabIdsByOwner.get(owner)?.delete(id)
    const tab: BrowserUseTabRuntime = {
      id,
      owner,
      userOwned,
      exposedToRenderer: userOwned,
      presentedInRenderer: userOwned,
      targetSessions: new Map()
    }
    runtime.tabs.set(id, tab)

    if (wc && !wc.isDestroyed()) this.observeTab(runtime, tab, wc)
    return tab
  }

  private observeTab(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime, page: Electron.WebContents): void {
    observeBrowserUseTab(tab, page, () => {
      this.detachDebugger(tab)
      runtime.tabs.delete(tab.id)
      this.forgetBackendTab(runtime, tab)
      if (runtime.selectedTabId === tab.id) runtime.selectedTabId = null
    })
  }

  private tabSnapshot(tab: BrowserUseTabRuntime): { url: string; title: string; loading: boolean } {
    const snapshot = this.viewerHost.snapshotState(tab.owner, tab.id)
    if (snapshot) return { url: snapshot.currentUrl, title: snapshot.title, loading: snapshot.loading }
    const wc = this.webContentsFor(tab.owner, tab.id)
    return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading() }
  }

  private setAutomationState(
    runtime: BrowserUseThreadRuntime,
    tab: BrowserUseTabRuntime,
    active: boolean,
    action?: string,
    release?: boolean
  ): void {
    const label = active ? runtime.runTitle : undefined
    if (label) runtime.labelledTabs.add(tab)
    this.viewerHost.setAutomationState(tab.owner, {
      tabId: tab.id,
      threadId: runtime.threadId,
      active,
      release,
      sessionName: runtime.sessionName,
      action,
      label
    })
  }

  private markAutomation(tab: BrowserUseTabRuntime, action: string): void {
    const runtime = this.getRuntimeForTab(tab)
    this.setAutomationState(runtime, tab, true, action)
  }

  private async goHistory(tab: BrowserUseTabRuntime, offset: -1 | 1): Promise<void> {
    const back = offset < 0
    this.markAutomation(tab, back ? 'back' : 'forward')
    this.clearNavigationFailure(tab)
    const history = await this.cdpCommand<{ currentIndex?: number; entries?: unknown[] }>(tab, 'Page.getNavigationHistory')
    if (!history?.entries?.[(history.currentIndex ?? -1) + offset]) {
      throw BrowserUseBackendError.navigationFailed(`Cannot navigate ${back ? 'back' : 'forward'}: no ${back ? 'previous' : 'next'} page in history.`)
    }
    const navigation = this.webContentsFor(tab.owner, tab.id).navigationHistory
    if (back) navigation.goBack()
    else navigation.goForward()
    await this.waitForHistoryLoad(tab)
  }

  private async reload(tab: BrowserUseTabRuntime): Promise<void> {
    this.markAutomation(tab, 'reload')
    this.clearNavigationFailure(tab)
    this.webContentsFor(tab.owner, tab.id).reload()
    await this.waitForHistoryLoad(tab)
  }

  private async waitForHistoryLoad(tab: BrowserUseTabRuntime): Promise<void> {
    const wc = this.webContentsFor(tab.owner, tab.id)
    if (wc.isLoading()) {
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: unknown) => {
          clearTimeout(timeout)
          wc.off('did-finish-load', done)
          wc.off('did-stop-loading', done)
          wc.off('did-fail-load', failed)
          if (error) reject(error)
          else resolve()
        }
        const done = () => finish()
        const failed = (...args: unknown[]) => {
          const failure = navigationFailureFromFailLoad(args, this.operationUrl(tab))
          if (!failure) return
          this.recordNavigationFailure(tab, failure)
          finish(navigationFailureError(failure))
        }
        const timeout = setTimeout(done, BROWSER_USE_HISTORY_LOAD_TIMEOUT_MS)
        wc.on('did-finish-load', done)
        wc.on('did-stop-loading', done)
        wc.on('did-fail-load', failed)
      })
    }
    this.throwIfNavigationFailed(tab)
  }

  private releaseTab(runtime: BrowserUseThreadRuntime, tab: BrowserUseTabRuntime, status?: BrowserFinalizeKeepStatus): void {
    this.setAutomationState(runtime, tab, false, status, true)
    this.viewports.release(tab)
    this.detachDebugger(tab)
    tab.disposeListeners?.()
    this.forgetBackendTab(runtime, tab)
    runtime.tabs.delete(tab.id)
    if (runtime.selectedTabId === tab.id) runtime.selectedTabId = null
  }

  private closeTab(tab: BrowserUseTabRuntime): void {
    if (tab.closed) return
    this.markAutomation(tab, 'close')
    const runtime = this.getRuntimeForTab(tab)
    const shouldNotifyRenderer = tab.presentedInRenderer === true
    this.detachDebugger(tab)
    this.forgetBackendTab(runtime, tab)
    this.viewerHost.destroyTab(tab.owner, tab.id)
    if (shouldNotifyRenderer) {
      this.emitClose(tab.owner, {
        threadId: runtime.threadId,
        tabId: tab.id
      })
    }
    runtime.tabs.delete(tab.id)
    tab.closed = true
    let closedTabIds = this.closedTabIdsByOwner.get(tab.owner)
    if (!closedTabIds) {
      closedTabIds = new Set()
      this.closedTabIdsByOwner.set(tab.owner, closedTabIds)
    }
    closedTabIds.add(tab.id)
    if (runtime.selectedTabId === tab.id) runtime.selectedTabId = null
  }

  private getRuntimeForTab(tab: BrowserUseTabRuntime): BrowserUseThreadRuntime {
    for (const runtime of this.runtimes.values()) {
      if (runtime.tabs.get(tab.id) === tab) return runtime
    }
    throw BrowserUseBackendError.pageClosed(tab.id)
  }

  private screenshotContext(tab: BrowserUseTabRuntime, signal?: AbortSignal): BrowserScreenshotContext {
    const runtime = this.getRuntimeForTab(tab)
    const page = this.webContentsFor(tab.owner, tab.id)
    return {
      tabId: tab.id, page,
      layoutSize: this.viewerHost.getLayoutSize(tab.owner, tab.id),
      visible: this.viewerHost.isVisible(tab.owner, tab.id),
      timeoutMs: this.operationTimeoutMs(),
      signal: signal ?? runtime.activeAbortSignal,
      send: async (method, params) => await page.debugger.sendCommand(method, params),
      setSurface: size => this.viewerHost.setCaptureSurface(tab.owner, tab.id, size),
      diagnostic: message => runtime.logs.push(`${message} tab=${tab.id}`)
    }
  }

  private async screenshot(
    tab: BrowserUseTabRuntime,
    options?: { fullPage?: boolean; clip?: Electron.Rectangle },
    signal?: AbortSignal
  ): Promise<BrowserUseImageResult> {
    this.markAutomation(tab, 'screenshot')
    await this.ensureDebuggerAttached(tab)
    await this.viewports.settled(tab)
    const dataBase64 = await this.withBrowserOperation(tab, 'screenshot', () =>
      this.screenshots.screenshot(this.screenshotContext(tab, signal), options))
    return { mediaType: 'image/jpeg', dataBase64 }
  }

}

export const browserUseManager = new BrowserUseManager()
export { BROWSER_USE_OPEN_CHANNEL, BROWSER_USE_CLOSE_CHANNEL }
