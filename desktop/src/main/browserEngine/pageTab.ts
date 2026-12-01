import { BrowserUseBackendError } from '../browserUseBackendServer'
import { BrowserFrameSessions, TOP_FRAME_TARGET, type BrowserFrameSend, type BrowserFrameTarget } from './frames'
import type { EngineOperations } from './engineOperations'

const FRAME_OBJECT_GROUP = 'dotcraft-browser-use-frames'

export interface BrowserEngineSession {
  session_id: string
  turn_id: string
  evaluation_id?: string
}

export interface BrowserEngineLease {
  session: BrowserEngineSession
  isActive(): boolean
  log(text: string): void
}

export interface EngineTimeouts {
  operationMs: number
  blankTabReadyMs: number
}

export interface EngineLogEntry {
  level: string
  message: string
  timestamp: string
  url?: string
}

export interface EngineClipboardEntry {
  mime_type: string
  text?: string
  base64?: string
}

export interface EngineClipboardItem {
  entries: EngineClipboardEntry[]
  presentation_style?: 'unspecified' | 'inline' | 'attachment'
}

export interface NavigationFailureData {
  errorCode?: number
  errorDescription: string
  validatedURL: string
  finalURL: string
  isMainFrame: boolean
}

export interface TabSnapshot {
  url: string
  title: string
  loading: boolean
  navigationFailure: NavigationFailureData | null
}

export type TabEventListener = (method: string, params: Record<string, unknown>, sessionId?: string) => void

export class EngineTabState {
  readonly frames = new BrowserFrameSessions()
  readonly listeners = new Set<TabEventListener>()
  logs: EngineLogEntry[] = []
  readonly loggedEvents = new Set<string>()
  clipboardItems: EngineClipboardItem[] = []
  url = 'about:blank'
  mainFrameId: string | null = null
  ready: Promise<void> | null = null
}

export type BackendCall = (method: string, params: Record<string, unknown>) => Promise<unknown>

export class PageTab {
  readonly send: BrowserFrameSend

  constructor(
    readonly id: number,
    readonly state: EngineTabState,
    readonly call: BackendCall,
    readonly lease: BrowserEngineLease,
    readonly timeouts: EngineTimeouts,
    readonly operations: EngineOperations
  ) {
    this.send = async (method, params, sessionId) => await this.cdp(method, params, sessionId)
  }

  async cdp<T = unknown>(method: string, commandParams: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    return await this.call('executeCdp', {
      target: { tabId: this.id, ...(sessionId ? { sessionId } : {}) },
      method,
      commandParams,
      passive: true
    }) as T
  }

  async command<T = unknown>(type: string, params: Record<string, unknown> = {}): Promise<T> {
    return await this.call('executeUnhandledCommand', { type, tab_id: this.id, ...params }) as T
  }

  async snapshot(): Promise<TabSnapshot> {
    const snapshot = await this.command<TabSnapshot>('tab_state')
    if (snapshot.url) this.state.url = snapshot.url
    return snapshot
  }

  cancelledError(operation: string): Error {
    return new Error(`Browser operation '${operation}' was cancelled for tab ${this.id}.`)
  }

  async executeJavaScript<T = unknown>(
    source: string,
    operation: string,
    userGesture = true,
    target: BrowserFrameTarget = TOP_FRAME_TARGET
  ): Promise<T> {
    const result = await this.evaluateInFrame<T>(target, source, operation, { returnByValue: true, userGesture })
    if (result.unserializableValue != null) return result.unserializableValue as T
    return result.value as T
  }

  async evaluateFrameHandle(target: BrowserFrameTarget, source: string, operation: string): Promise<string | undefined> {
    const result = await this.evaluateInFrame(target, source, operation, {
      returnByValue: false,
      userGesture: false,
      objectGroup: FRAME_OBJECT_GROUP
    })
    return result.objectId
  }

  async releaseFrameHandles(target: BrowserFrameTarget): Promise<void> {
    await this.cdp('Runtime.releaseObjectGroup', { objectGroup: FRAME_OBJECT_GROUP }, target.sessionId).catch(() => {})
  }

  private evaluateInFrame<T = unknown>(
    target: BrowserFrameTarget,
    source: string,
    operation: string,
    options: { returnByValue: boolean; userGesture: boolean; objectGroup?: string }
  ): Promise<{ value?: T; unserializableValue?: string; objectId?: string }> {
    return this.operations.run(this, operation, async () => {
      const result = await this.state.frames.evaluate(this.send, target, {
        expression: source,
        awaitPromise: true,
        ...options
      }) as {
        result?: { value?: T; unserializableValue?: string; objectId?: string }
        exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } }
      }
      if (result.exceptionDetails) {
        const details = result.exceptionDetails
        const message = details.exception?.description ||
          (details.exception?.value == null ? undefined : String(details.exception.value)) ||
          details.text ||
          `JavaScript evaluation failed during ${operation}`
        throw new Error(message)
      }
      return result.result ?? {}
    })
  }

  delay(timeoutMs: number, operation: string): Promise<void> {
    if (!this.lease.isActive()) return Promise.reject(this.cancelledError(operation))
    return new Promise((resolve) => setTimeout(resolve, timeoutMs))
  }
}

export function navigationFailureError(failure: NavigationFailureData): BrowserUseBackendError {
  return BrowserUseBackendError.navigationFailed(
    failure.errorDescription || `Navigation failed${failure.errorCode == null ? '' : ` (${failure.errorCode})`}`,
    {
      errorCode: failure.errorCode,
      errorDescription: failure.errorDescription,
      validatedURL: failure.validatedURL,
      finalURL: failure.finalURL,
      isMainFrame: failure.isMainFrame
    }
  )
}

export function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}
