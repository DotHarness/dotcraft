import { describe, expect, it } from 'vitest'
import { BrowserPageEngine, type BrowserEngineLease, type EngineBackend } from '../browserEngine/browserEngine'
import { BrowserUseBackendError } from '../browserUseBackendServer'

interface CdpCall {
  method: string
  sessionId?: string
  commandParams: Record<string, unknown>
  params: Record<string, unknown>
}

type CdpHandler = (call: CdpCall) => unknown

class FakePrimitiveBackend implements EngineBackend {
  readonly calls: Array<{ method: string; params: Record<string, unknown> }> = []
  readonly cdpCalls: CdpCall[] = []
  readonly state = { url: 'https://app.example/', title: 'Fixture', loading: false, navigationFailure: null as Record<string, unknown> | null }
  private readonly listeners: Array<(method: string, params: Record<string, unknown>) => void> = []

  constructor(private readonly cdp: CdpHandler) {}

  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ method, params })
    if (method === 'attach') return { ok: true }
    if (method === 'createTab') return { id: 2, tabId: 2 }
    if (method === 'executeUnhandledCommand') {
      if (params.type === 'tab_state') return { ...this.state }
      return {}
    }
    if (method !== 'executeCdp') throw new Error(`Unexpected primitive ${method}`)
    const target = params.target as { sessionId?: string }
    const call = { method: String(params.method), sessionId: target.sessionId, commandParams: params.commandParams as Record<string, unknown>, params }
    this.cdpCalls.push(call)
    return await this.cdp(call)
  }

  onEvent(listener: (method: string, params: Record<string, unknown>) => void): void {
    this.listeners.push(listener)
  }

  onClose(): void {}

  emit(method: string, params: Record<string, unknown> = {}, sessionId?: string): void {
    for (const listener of this.listeners) {
      listener('onCDPEvent', { source: { tabId: 1, ...(sessionId ? { sessionId } : {}) }, method, params })
    }
  }

  expressions(sessionId?: string): string[] {
    return this.cdpCalls
      .filter((call) => call.method === 'Runtime.evaluate' && call.sessionId === sessionId)
      .map((call) => String(call.commandParams.expression))
  }
}

function value(result: unknown) {
  return { result: { value: result } }
}

function readyPage(expression: string): unknown {
  if (expression.includes('Boolean(window.__dotcraftBrowserUseSnapshot')) return value(true)
  if (expression.includes('bodyTextLength')) {
    return value({ url: 'https://app.example/', title: 'Fixture', readyState: 'complete', hasBody: true, bodyTextLength: 4, interactiveCount: 1, appRootTextLength: 0 })
  }
  return undefined
}

function lease(overrides: Partial<BrowserEngineLease> = {}): BrowserEngineLease & { logs: string[] } {
  const logs: string[] = []
  return { session: { session_id: 'thread-1', turn_id: 'turn-1', evaluation_id: 'eval-1' }, isActive: () => true, log: (text) => logs.push(text), logs, ...overrides }
}

function engineFor(backend: FakePrimitiveBackend, timeouts: { operationMs?: number } = {}) {
  return new BrowserPageEngine({ connect: async () => backend, timeouts })
}

function framesPage(backend: () => FakePrimitiveBackend): CdpHandler {
  return ({ method, sessionId, commandParams }) => {
    const expression = String(commandParams.expression ?? '')
    if (method === 'Target.setAutoAttach' && !sessionId && commandParams.autoAttach === true) {
      backend().emit('Target.attachedToTarget', { sessionId: 'oopif-1', targetInfo: { type: 'iframe', targetId: 'frame-oopif' } })
      return {}
    }
    if (method === 'Page.getFrameTree') {
      return { frameTree: { frame: sessionId ? { id: 'frame-oopif', loaderId: 'oopif-doc' } : { id: 'main', loaderId: 'main-doc' } } }
    }
    if (method === 'DOM.describeNode') return { node: { frameId: commandParams.objectId === 'pay-handle' ? 'frame-oopif' : 'frame-same' } }
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 9 }
    if (method === 'DOM.getFrameOwner') return { backendNodeId: commandParams.frameId === 'frame-oopif' ? 7 : 8 }
    if (method === 'DOM.getBoxModel') {
      return commandParams.backendNodeId === 7
        ? { model: { content: [100, 200, 300, 200, 300, 400, 100, 400] } }
        : { model: { content: [0, 500, 100, 500, 100, 600, 0, 600] } }
    }
    if (method !== 'Runtime.evaluate') return {}
    if (expression.includes('innerWidth')) return value(sessionId ? { width: 200, height: 200 } : { width: 100, height: 100 })
    const ready = readyPage(expression)
    if (ready) return ready
    if (expression.includes('__dotcraftBrowserUseOpaqueFrame(0)')) return { result: { objectId: 'pay-handle' } }
    if (expression.includes('__dotcraftBrowserUseOpaqueFrame(1)')) return { result: { objectId: 'same-handle' } }
    if (expression.includes('__dotcraftBrowserUseFrameRoute') && expression.includes('consumed')) return value(1)
    if (expression.includes('__dotcraftBrowserUseFrameRoute')) return { result: { objectId: 'pay-handle' } }
    if (expression.includes('__dotcraftBrowserUseLocator')) return value({ x: 15, y: 25 })
    if (expression.includes('__dotcraftBrowserUseSnapshot')) {
      if (sessionId === 'oopif-1') return value({ title: '', url: '', bodyText: 'Pay', elements: [{ ref: 'b', role: 'button', name: 'Pay', boundingBox: { x: 10, y: 20, width: 20, height: 10 } }] })
      if (commandParams.contextId === 9) return value({ title: '', url: '', bodyText: 'Code', elements: [{ ref: 'c', role: 'textbox', name: 'Code', boundingBox: { x: 5, y: 5, width: 10, height: 10 } }] })
      return value({
        title: 'Fixture', url: 'https://app.example/', bodyText: 'Top',
        elements: [{ ref: 'a', role: 'button', name: 'Top button', boundingBox: { x: 1, y: 2, width: 10, height: 10 } }],
        frames: [{ name: 'pay', frameSelectors: ['#pay'] }, { name: 'code', frameSelectors: ['#code'] }]
      })
    }
    return value(null)
  }
}

describe('browser page engine over backend primitives', () => {
  it('snapshots out-of-process and same-process frames in page coordinates', async () => {
    let backend!: FakePrimitiveBackend
    backend = new FakePrimitiveBackend(framesPage(() => backend))
    const engine = engineFor(backend)

    const result = await engine.execute('pipe', { type: 'playwright_dom_snapshot', tab_id: 1 }, lease()) as { dom_snapshot: string }
    const snapshot = JSON.parse(result.dom_snapshot)

    expect(snapshot.bodyText).toBe('Top\nPay\nCode')
    expect(snapshot.elements.map((element: { name: string }) => element.name)).toEqual(['Top button', 'Pay', 'Code'])
    expect(snapshot.elements[0].frameSelectors).toBeUndefined()
    expect(snapshot.elements[1]).toMatchObject({ frameSelectors: ['#pay'], boundingBox: { x: 110, y: 220, width: 20, height: 10 } })
    expect(snapshot.elements[2]).toMatchObject({ frameSelectors: ['#code'], boundingBox: { x: 5, y: 505, width: 10, height: 10 } })
    expect(snapshot.accessibilitySnapshot).toContain('- iframe "pay" [frameSelectors=["#pay"]]:')
    expect(backend.cdpCalls.find((call) => call.method === 'Page.createIsolatedWorld')?.commandParams).toMatchObject({ frameId: 'frame-same' })
    expect(backend.calls.filter((call) => call.method === 'executeCdp').every((call) =>
      call.params.passive === true && call.params.session_id === 'thread-1' && call.params.turn_id === 'turn-1')).toBe(true)
  })

  it('routes a locator click through a frame selector into the frame target and maps the point', async () => {
    let backend!: FakePrimitiveBackend
    backend = new FakePrimitiveBackend(framesPage(() => backend))
    const engine = engineFor(backend)

    const result = await engine.execute('pipe', {
      type: 'playwright_locator_operation', tab_id: 1,
      descriptor: { kind: 'role', value: 'button', name: 'Pay', frameSelectors: ['#pay'] }, operation: 'prepareClick', payload: { force: false }
    }, lease())

    expect(result).toEqual({ value: { x: 115, y: 225 } })
    const locator = backend.expressions('oopif-1').find((expression) => expression.includes('__dotcraftBrowserUseLocator('))
    expect(locator).toContain('"prepareClick"')
    expect(locator).toContain('"frameSelectors":[]')
  })

  it('waits for the load event delivered as a CDP event', async () => {
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => method === 'Runtime.evaluate' ? readyPage(String(commandParams.expression)) ?? value(null) : {})
    backend.state.loading = true
    const engine = engineFor(backend)

    const pending = engine.execute('pipe', { type: 'playwright_wait_for_load_state', tab_id: 1, state: 'load', timeout_ms: 5_000 }, lease())
    await new Promise((resolve) => setTimeout(resolve, 30))
    backend.state.loading = false
    backend.emit('Page.loadEventFired', { timestamp: 1 })

    await expect(pending).resolves.toEqual({})
  })

  it('fails load waits with structured navigation failures and rejects Chromium error pages', async () => {
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => method === 'Runtime.evaluate' ? readyPage(String(commandParams.expression)) ?? value(null) : {})
    backend.state.loading = true
    const engine = engineFor(backend)
    const failure = { errorCode: -105, errorDescription: 'net::ERR_NAME_NOT_RESOLVED', validatedURL: 'https://missing.example/', finalURL: 'https://app.example/', isMainFrame: true }

    const pending = engine.execute('pipe', { type: 'playwright_wait_for_load_state', tab_id: 1, state: 'load', timeout_ms: 5_000 }, lease())
    await new Promise((resolve) => setTimeout(resolve, 30))
    backend.emit('Page.navigationBlocked', failure)

    await expect(pending).rejects.toMatchObject({ code: -32012, message: 'NavigationFailed: net::ERR_NAME_NOT_RESOLVED', data: failure })
    backend.state.loading = false
    backend.state.url = 'chrome-error://chromewebdata/'
    await expect(engine.execute('pipe', { type: 'playwright_dom_snapshot', tab_id: 1 }, lease()))
      .rejects.toThrow('NavigationFailed: Chromium error page after navigation.')
  })

  it('stops sending primitives and drops results once its evaluation is no longer active', async () => {
    let release!: (result: unknown) => void
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => {
      if (method === 'Runtime.evaluate' && String(commandParams.expression).includes('activeElement')) {
        return new Promise((resolve) => { release = resolve })
      }
      return {}
    })
    const engine = engineFor(backend)
    let active = true
    const evaluation = lease({ isActive: () => active })
    const focusedEvaluate = { type: 'focused_frame_evaluate', tab_id: 1, expression: 'document.title' }

    const pending = engine.execute('pipe', focusedEvaluate, evaluation)
    await new Promise((resolve) => setTimeout(resolve, 20))
    active = false
    const sent = backend.calls.length
    release({ result: { objectId: 'late-frame' } })

    await expect(pending).rejects.toThrow(/^CommandCancelled:/)
    await expect(engine.execute('pipe', focusedEvaluate, evaluation)).rejects.toThrow(/^CommandCancelled:/)
    expect(backend.calls).toHaveLength(sent)
  })

  it('times out hung page evaluation with recent operation diagnostics', async () => {
    const backend = new FakePrimitiveBackend(({ method }) => method === 'Runtime.evaluate' ? new Promise(() => {}) : {})
    const engine = engineFor(backend, { operationMs: 25 })
    const evaluation = lease()

    const error = await engine.execute('pipe', { type: 'playwright_dom_snapshot', tab_id: 1, timeoutMs: 5_000 }, evaluation).catch((reason: Error) => reason)

    expect(error).toMatchObject({ code: -32010, message: expect.stringContaining("Browser operation 'domSnapshot.ready' timed out after 25ms for tab 1 at https://app.example/") })
    expect(evaluation.logs.join('\n')).toContain('Recent browser operations')
  })

  it('records console API calls and uncaught exceptions as dev logs', async () => {
    let backend!: FakePrimitiveBackend
    backend = new FakePrimitiveBackend(({ method }) => {
      if (method === 'Runtime.enable') {
        backend.emit('Runtime.consoleAPICalled', { type: 'warning', args: [{ type: 'string', value: 'warning from page' }] })
        backend.emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'error from page' }] })
        backend.emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } } })
        backend.emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'from a frame' }] }, 'oopif-1')
      }
      return {}
    })
    backend.state.url = 'about:blank'
    const engine = engineFor(backend)

    const warnings = await engine.execute('pipe', { type: 'tab_dev_logs', tab_id: 1, filter: 'warning', levels: ['warn'], limit: 5 }, lease())
    const all = await engine.execute('pipe', { type: 'tab_dev_logs', tab_id: 1 }, lease()) as { logs: Array<{ level: string; message: string }> }

    expect(warnings).toMatchObject({ logs: [{ level: 'warn', message: 'warning from page', url: 'about:blank' }] })
    expect(all.logs.map((entry) => [entry.level, entry.message])).toEqual([
      ['warn', 'warning from page'],
      ['error', 'error from page'],
      ['error', 'Uncaught Error: boom']
    ])
  })

  it('fails tabs content with ResultTooLarge instead of an empty result when a page exceeds the limit', async () => {
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => {
      const expression = String(commandParams.expression ?? '')
      if (method !== 'Runtime.evaluate') return {}
      if (expression.includes('document.body.innerText')) throw BrowserUseBackendError.resultTooLarge('executeCdp result exceeded 1048576 bytes.')
      return readyPage(expression) ?? value(null)
    })
    const engine = engineFor(backend)

    await expect(engine.execute('pipe', { type: 'tabs_content', urls: ['https://big.example/'], content_type: 'text' }, lease()))
      .rejects.toThrow(/^ResultTooLarge:/)
  })

  it('fails tabs content with BridgeDisconnected when the browser goes away mid-batch', async () => {
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => {
      const expression = String(commandParams.expression ?? '')
      if (method !== 'Runtime.evaluate') return {}
      if (expression.includes('document.body.innerText')) throw new Error('BridgeDisconnected: the browser backend disconnected.')
      return readyPage(expression) ?? value(null)
    })
    const engine = engineFor(backend)

    await expect(engine.execute('pipe', { type: 'tabs_content', urls: ['https://a.example/', 'https://b.example/'], content_type: 'text' }, lease()))
      .rejects.toThrow(/^BridgeDisconnected:/)
  })

  it('closes a tabs content tab whose page could not be prepared', async () => {
    const backend = new FakePrimitiveBackend(({ method }) => {
      if (method === 'Page.enable') throw new Error('Debugger is not attached to the tab.')
      return {}
    })
    const engine = engineFor(backend)

    const result = await engine.execute('pipe', { type: 'tabs_content', urls: ['https://a.example/'], content_type: 'text' }, lease())

    expect(result).toEqual({ results: [{ url: 'https://a.example/', title: null, content: null }] })
    expect(backend.calls).toContainEqual(expect.objectContaining({ method: 'executeUnhandledCommand', params: expect.objectContaining({ type: 'close_tab', tab_id: 2 }) }))
  })

  it('re-prepares a tab after the backend reports its debugger detached without duplicating replayed logs', async () => {
    let backend!: FakePrimitiveBackend
    backend = new FakePrimitiveBackend(({ method }) => {
      if (method === 'Runtime.enable') backend.emit('Runtime.consoleAPICalled', { type: 'log', timestamp: 1_700_000_000_000, args: [{ type: 'string', value: 'loaded' }] })
      return {}
    })
    const engine = engineFor(backend)
    const attaches = () => backend.calls.filter((call) => call.method === 'attach').length

    await engine.execute('pipe', { type: 'tab_dev_logs', tab_id: 1 }, lease())
    await engine.execute('pipe', { type: 'tab_dev_logs', tab_id: 1 }, lease())
    backend.emit('Inspector.detached', { reason: 'detached' })
    const result = await engine.execute('pipe', { type: 'tab_dev_logs', tab_id: 1 }, lease())

    expect(attaches()).toBe(2)
    expect(result).toEqual({ logs: [{ level: 'info', message: 'loaded', timestamp: '2023-11-14T22:13:20.000Z', url: 'https://app.example/' }] })
  })

  it('captures screenshots through CDP in CSS pixels for backends without a capture surface', async () => {
    const image = 'x'.repeat(1024 * 1024 + 16)
    const backend = new FakePrimitiveBackend(({ method, commandParams }) => {
      if (method === 'Page.getLayoutMetrics') {
        return {
          cssContentSize: { x: 0, y: 0, width: 1200, height: 3000 },
          cssVisualViewport: { pageX: 0, pageY: 40, clientWidth: 1200, clientHeight: 800 }
        }
      }
      if (method === 'Runtime.evaluate' && commandParams.expression === 'window.devicePixelRatio') return value(2)
      if (method === 'Page.captureScreenshot') return { data: image }
      return {}
    })
    const engine = engineFor(backend)

    const viewport = await engine.execute('pipe', { type: 'tab_screenshot', tab_id: 1 }, lease())
    await engine.execute('pipe', { type: 'tab_screenshot', tab_id: 1, fullPage: true }, lease())
    await engine.execute('pipe', { type: 'tab_screenshot', tab_id: 1, cropX: 10, cropY: 20, cropWidth: 30, cropHeight: 40 }, lease())

    expect(viewport).toEqual({ data: image })
    expect(backend.cdpCalls.filter((call) => call.method === 'Page.captureScreenshot').map((call) => call.commandParams)).toEqual([
      { format: 'jpeg', quality: 80, clip: { x: 0, y: 40, width: 1200, height: 800, scale: 0.5 } },
      { format: 'jpeg', quality: 80, captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1200, height: 3000, scale: 0.5 } },
      { format: 'jpeg', quality: 80, captureBeyondViewport: true, clip: { x: 10, y: 20, width: 30, height: 40, scale: 0.5 } }
    ])
    expect(backend.calls.some((call) => call.method === 'executeUnhandledCommand' && call.params.type === 'tab_screenshot')).toBe(false)
  })
})
