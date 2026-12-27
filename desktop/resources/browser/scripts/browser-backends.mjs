import { Buffer } from 'node:buffer'
import { readdir } from 'node:fs/promises'
import { tmpdir, platform } from 'node:os'
import path from 'node:path'
import { asArray, asObject } from './browser-input.mjs'

const FRAME_HEADER_BYTES = 4
const REQUEST_META_KEY = 'x-dotcraft-turn-metadata'
const PIPE_DIR_NAME = 'dotcraft-browser-use'
const WINDOWS_PIPE_PREFIX = '\\\\.\\pipe\\dotcraft-browser-use'
const PROBE_TIMEOUT_MS = 2_000
const IAB_DISCONNECTED_MESSAGE = 'native pipe closed before response'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function frameMessage(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  const frame = Buffer.allocUnsafe(FRAME_HEADER_BYTES + body.byteLength)
  frame.writeUInt32LE(body.byteLength, 0)
  body.copy(frame, FRAME_HEADER_BYTES)
  return frame
}

class FrameDecoder {
  buffer = Buffer.alloc(0)

  push(chunk) {
    if (chunk?.byteLength > 0) {
      this.buffer = Buffer.concat([
        this.buffer,
        Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      ])
    }
    const messages = []
    for (;;) {
      if (this.buffer.byteLength < FRAME_HEADER_BYTES) break
      const length = this.buffer.readUInt32LE(0)
      if (length > 16 * 1024 * 1024) throw new Error('Browser backend frame exceeds the maximum allowed size.')
      const frameLength = FRAME_HEADER_BYTES + length
      if (this.buffer.byteLength < frameLength) break
      messages.push(JSON.parse(this.buffer.subarray(FRAME_HEADER_BYTES, frameLength).toString('utf8')))
      this.buffer = this.buffer.subarray(frameLength)
    }
    return messages
  }
}

class BrowserClientError extends Error {
  constructor(error) {
    const details = asObject(error)
    const message = typeof details.message === 'string' && details.message
      ? details.message
      : String(error)
    super(message)
    this.name = 'BrowserClientError'
    if (details.code != null) this.code = details.code
    if (details.data != null) this.data = details.data
    const category = /^([A-Za-z][A-Za-z0-9_]*):/.exec(message)?.[1]
    if (category) this.category = category
  }
}

class RpcTransport {
  constructor(socket, closeMessage) {
    this.socket = socket
    this.closeMessage = closeMessage
    this.decoder = new FrameDecoder()
    this.nextId = 1
    this.pending = new Map()
    this.closed = false
    this.onEvent = null
    socket.on?.('data', (chunk) => this.handleData(chunk))
    socket.on?.('error', () => this.markClosed())
    socket.on?.('close', () => this.markClosed())
  }

  request(method, params = {}) {
    if (this.closed) return Promise.reject(new Error(this.closeMessage))
    const id = this.nextId++
    const payload = { jsonrpc: '2.0', id, method, params }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try {
        this.socket.write(frameMessage(payload))
      } catch (error) {
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  async close() {
    this.closed = true
    await new Promise((resolve) => {
      try {
        this.socket.end(resolve)
      } catch {
        resolve()
      }
    })
  }

  handleData(chunk) {
    let messages
    try {
      messages = this.decoder.push(chunk)
    } catch {
      this.socket.destroy?.()
      this.markClosed()
      return
    }
    for (const message of messages) this.handleMessage(message)
  }

  handleMessage(message) {
    if (message?.id != null) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(new BrowserClientError(message.error))
      } else {
        pending.resolve(message.result)
      }
      return
    }
    if (typeof message?.method === 'string') this.onEvent?.(message.method, message.params)
  }

  markClosed() {
    this.closed = true
    const error = new Error(this.closeMessage)
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
  }
}

const PAGE_ENGINE_COMMANDS = new Set([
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
  'focused_frame_evaluate'
])

function sessionParams(getTurnMetadata) {
  const metadata = asObject(getTurnMetadata())
  const sessionId = metadata.session_id ?? metadata.sessionId
  const turnId = metadata.turn_id ?? metadata.turnId ?? metadata.evaluation_id ?? metadata.evaluationId
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('Missing required browser session_id')
  if (typeof turnId !== 'string' || !turnId) throw new Error('Missing required browser turn_id')
  return {
    session_id: sessionId,
    turn_id: turnId,
    evaluation_id: metadata.evaluation_id ?? metadata.evaluationId,
    ...(metadata.is_subagent === true ? { is_subagent: true } : {})
  }
}

function extractNumericTabId(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value)
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed)
  }
  return null
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

export class BackendApi {
  constructor(globals, backend, getTurnMetadata) {
    this.globals = globals
    this.getTurnMetadata = getTurnMetadata
    this.handlers = new Map()
    this.candidate = backend.candidate
    this.transport = backend.transport
    this.info = normalizeInfo(backend.info)
    this.tabUrls = new Map()
    this.captureSurfaceScreenshots = asObject(backend.info).supportsCaptureSurfaceScreenshots === true
    this.transport.onEvent = (method, params) => {
      for (const handler of this.handlers.get(method) ?? []) {
        Promise.resolve().then(() => handler(params)).catch(() => {})
      }
    }
  }

  reportActivity(pageUrl) {
    this.globals.nodeRepl?.recordBrowserActivity?.({
      backend: this.info.type,
      ...(this.info.family ? { browserFamily: this.info.family } : {}),
      ...(isHttpUrl(pageUrl) ? { pageUrl: pageUrl.trim() } : {})
    })
  }

  rememberTabUrl(tabId, url) {
    const numericId = extractNumericTabId(tabId)
    if (numericId != null && typeof url === 'string' && url.trim()) {
      this.tabUrls.set(numericId, url.trim())
    }
  }

  recordTabUrl(tabId, url) {
    this.rememberTabUrl(tabId, url)
    this.reportActivity(url)
  }

  get closed() {
    return this.transport.closed
  }

  addEventListener(method, handler) {
    this.handlers.set(method, [...(this.handlers.get(method) ?? []), handler])
    return () => this.handlers.set(method, (this.handlers.get(method) ?? []).filter((item) => item !== handler))
  }

  async close() {
    await this.transport.close()
  }

  async request(method, params = {}) {
    if (method !== 'ping' && method !== 'getInfo') this.reportActivity()
    const result = await this.transport.request(method, method === 'ping' ? params : { ...params, ...sessionParams(this.getTurnMetadata) })
    this.recordRequestResult(method, params, result)
    return result
  }

  recordRequestResult(method, params, result) {
    if (method === 'getTabs' && Array.isArray(result)) {
      for (const raw of result) {
        const tab = asObject(raw)
        this.rememberTabUrl(tab.id ?? tab.tabId ?? tab.tab_id, tab.url)
      }
      return
    }
    if (method === 'createTab' || method === 'claimUserTab') {
      const tab = asObject(result)
      this.recordTabUrl(tab.id ?? tab.tabId ?? tab.tab_id, tab.url)
      return
    }
    if (method === 'executeCdp') {
      const tabId = extractNumericTabId(asObject(params.target).tabId)
      if (params.method === 'Page.navigate' && isHttpUrl(asObject(params.commandParams).url)) {
        this.recordTabUrl(tabId, asObject(params.commandParams).url)
      } else if (tabId != null) {
        const cached = this.tabUrls.get(tabId)
        if (cached) this.reportActivity(cached)
      }
      return
    }
    if (method === 'executeUnhandledCommand') {
      this.recordUnhandledResult(params, result)
    }
  }

  recordUnhandledResult(params, result) {
    const command = asObject(params)
    if (command.type === 'tabs_content' && Array.isArray(command.urls)) {
      const firstUrl = command.urls.find(isHttpUrl)
      if (firstUrl) this.reportActivity(firstUrl)
      return
    }
    const tabId = extractNumericTabId(command.tab_id ?? command.tabId)
    const resultUrl = asObject(result).url
    if (isHttpUrl(resultUrl)) {
      this.recordTabUrl(tabId, resultUrl)
      return
    }
    if (tabId != null) {
      const cached = this.tabUrls.get(tabId)
      if (cached) this.reportActivity(cached)
    }
  }

  ping() { return this.request('ping') }
  getInfo() { return this.request('getInfo') }
  getTabs() { return this.request('getTabs') }
  getUserTabs() { return this.request('getUserTabs') }
  getUserHistory(params) { return this.request('getUserHistory', params) }
  claimUserTab(tabId) { return this.request('claimUserTab', { tabId: Number(tabId) }) }
  createTab(params = {}) { return this.request('createTab', params) }
  finalizeTabs(keep) { return this.request('finalizeTabs', { keep }) }
  nameSession(name) { return this.request('nameSession', { name }) }
  attach(tabId) { return this.request('attach', { tabId: Number(tabId) }) }
  detach(tabId) { return this.request('detach', { tabId: Number(tabId) }) }
  attachTarget(tabId, targetId) { return this.request('attachTarget', { tabId: Number(tabId), targetId }) }
  detachTarget(tabId, targetId) { return this.request('detachTarget', { tabId: Number(tabId), targetId }) }
  moveMouse(params) { return this.request('moveMouse', params) }
  async executeUnhandledCommand(params) {
    const type = params?.type
    const pageCommand = PAGE_ENGINE_COMMANDS.has(type) || (type === 'tab_screenshot' && !this.captureSurfaceScreenshots)
    if (!pageCommand) return await this.request('executeUnhandledCommand', params)
    if (this.transport.closed) throw new Error(this.transport.closeMessage)
    this.reportActivity()
    try {
      const result = await this.globals.nodeRepl.browser.execute(this.candidate, params)
      this.recordUnhandledResult(params, result)
      return result
    } catch (error) {
      throw new BrowserClientError(error)
    }
  }
  executeCdp(target, method, commandParams = {}, timeoutMs) {
    return this.request('executeCdp', { target, method, commandParams, timeoutMs })
  }
}

export function turnMetadata(globals) {
  const fromRequest = globals?.nodeRepl?.requestMeta?.[REQUEST_META_KEY]
  if (fromRequest && typeof fromRequest === 'object') return fromRequest
  const session = globals?.dotcraft?.browserSession
  if (!session || typeof session !== 'object') return null
  return {
    session_id: session.sessionId,
    thread_id: session.threadId,
    turn_id: session.turnId ?? session.evaluationId,
    evaluation_id: session.evaluationId,
    backend_id: session.backendId ?? 'iab',
    ...(session.isSubagent === true ? { is_subagent: true } : {})
  }
}

async function candidatePipePaths(globals) {
  if (platform() === 'win32') {
    const root = '\\\\.\\pipe\\'
    try {
      return (await readdir(root))
        .map((name) => `${root}${name}`)
        .filter((candidate) => candidate.toLowerCase().startsWith(WINDOWS_PIPE_PREFIX))
    } catch {
      return []
    }
  }
  const dir = path.join(globals?.nodeRepl?.tmpDir ?? tmpdir(), PIPE_DIR_NAME)
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.sock')).map((name) => path.join(dir, name))
  } catch {
    return []
  }
}

async function probeBackend(globals, candidate, getTurnMetadata) {
  const socket = await globals.nodeRepl.nativePipe.createConnection(candidate)
  const transport = new RpcTransport(socket, IAB_DISCONNECTED_MESSAGE)
  let timer
  try {
    const info = await Promise.race([
      transport.request('getInfo', sessionParams(getTurnMetadata)),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Browser backend did not answer.')), PROBE_TIMEOUT_MS) })
    ])
    return { candidate, transport, info: asObject(info) }
  } catch (error) {
    await transport.close().catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
}

const BACKEND_TYPES = new Set(['iab', 'extension'])
const EXTENSION_FAMILY_NAMES = { chrome: 'Google Chrome', edge: 'Microsoft Edge' }

export function missingBrowserError(key, available) {
  const ids = available.map((browser) => browser.id).join(', ')
  if (key === 'extension') {
    return new Error(`BridgeDisconnected: No browser with the DotCraft extension is available. Available browser ids: ${ids}.`)
  }
  if (Object.hasOwn(EXTENSION_FAMILY_NAMES, key)) {
    return new Error(`BridgeDisconnected: ${EXTENSION_FAMILY_NAMES[key]} is not available. Available browser ids: ${ids}.`)
  }
  return new Error(`Browser not found: ${key}. Available browser ids: ${ids}.`)
}

export async function discoverBackends(globals, getTurnMetadata, attempts = 5) {
  const sessionId = getTurnMetadata()?.session_id
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const discovered = []
    for (const candidate of await candidatePipePaths(globals)) {
      try {
        const backend = await probeBackend(globals, candidate, getTurnMetadata)
        const metadata = asObject(backend.info.metadata)
        if (!BACKEND_TYPES.has(backend.info.type ?? backend.info.id) ||
            (sessionId && metadata.dotcraftSessionId && metadata.dotcraftSessionId !== sessionId)) {
          await backend.transport.close().catch(() => {})
          continue
        }
        discovered.push(backend)
      } catch {
        // Discovery is best-effort across stale or foreign pipe candidates.
      }
    }
    if (discovered.length > 0 || attempt + 1 >= attempts) return discovered
    await sleep(25)
  }
  return []
}

export function extensionDisconnectedMessage(info) {
  return `BridgeDisconnected: ${info.name} is not connected to DotCraft. Confirm ${info.name} is open and the DotCraft extension is enabled.`
}

export function normalizeInfo(info) {
  const raw = asObject(info)
  const type = BACKEND_TYPES.has(raw.type ?? raw.id) ? String(raw.type ?? raw.id) : 'iab'
  const family = type === 'extension' && typeof raw.family === 'string' && raw.family ? raw.family : undefined
  return {
    ...raw,
    id: family ?? type,
    type,
    ...(family ? { family } : {}),
    name: String(raw.name ?? 'DotCraft Browser'),
    metadata: asObject(raw.metadata),
    capabilities: {
      browser: asArray(asObject(raw.capabilities).browser),
      tab: asArray(asObject(raw.capabilities).tab),
      docs: asObject(asObject(raw.capabilities).docs)
    }
  }
}
