import { vi } from 'vitest'

type Listener = (...args: any[]) => unknown

export interface FakeTab {
  id: number
  windowId: number
  url: string
  title?: string
  status?: string
  active?: boolean
}

function chromeEvent() {
  const listeners: Listener[] = []
  return {
    addListener: (listener: Listener) => { listeners.push(listener) },
    fire: (...args: unknown[]) => listeners.map((listener) => listener(...args))
  }
}

const backendModule = new URL('../../../../resources/plugins/dotcraft-bundled/plugins/browser/extension/backend.js', import.meta.url).href

export const CHROME_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36'
export const EDGE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'

export async function createFakeExtensionBackend(initialTabs: FakeTab[] = [], userAgent = CHROME_USER_AGENT) {
  const tabs = new Map(initialTabs.map((tab) => [tab.id, { status: 'complete', title: '', active: false, ...tab }]))
  const attached = new Set<number>()
  const storage = new Map<string, unknown>()
  const overlayMessages: Array<{ tabId: number; message: Record<string, unknown> }> = []
  let cdp: (target: { tabId: number; sessionId?: string }, method: string, params: Record<string, unknown>) => unknown =
    (target, method, params) => {
      if (method !== 'Page.navigate') return {}
      tabs.set(target.tabId, { ...tabs.get(target.tabId)!, url: String(params.url) })
      return { frameId: 'main', loaderId: 'loader' }
    }
  let nextGroupId = 100

  const chrome = {
    runtime: { getManifest: () => ({ version: '0.3.0' }) },
    storage: {
      local: {
        get: vi.fn(async (key: string) => (storage.has(key) ? { [key]: storage.get(key) } : {})),
        set: vi.fn(async (values: Record<string, unknown>) => { for (const [key, value] of Object.entries(values)) storage.set(key, value) })
      }
    },
    windows: {
      getLastFocused: vi.fn(async () => ({ id: 1 })),
      get: vi.fn(async () => ({ id: 1, focused: true }))
    },
    tabs: {
      get: vi.fn(async (tabId: number) => {
        const tab = tabs.get(tabId)
        if (!tab) throw new Error(`No tab with id: ${tabId}.`)
        return { ...tab }
      }),
      query: vi.fn(async () => [...tabs.values()].map((tab) => ({ ...tab }))),
      create: vi.fn(async (options: { url: string; active?: boolean; windowId?: number }) => {
        const id = Math.max(0, ...tabs.keys()) + 1
        const tab = { id, windowId: options.windowId ?? 1, url: options.url, title: '', status: 'complete', active: options.active === true }
        tabs.set(id, tab)
        return { ...tab }
      }),
      update: vi.fn(async (tabId: number, update: Partial<FakeTab>) => {
        const tab = { ...tabs.get(tabId)!, ...update }
        tabs.set(tabId, tab)
        return { ...tab }
      }),
      remove: vi.fn(async (tabId: number) => {
        tabs.delete(tabId)
        chrome.tabs.onRemoved.fire(tabId)
      }),
      group: vi.fn(async (options: { groupId?: number }) => options.groupId ?? nextGroupId++),
      sendMessage: vi.fn(async (tabId: number, message: Record<string, unknown>) => {
        overlayMessages.push({ tabId, message })
        return { ok: true }
      }),
      onUpdated: chromeEvent(),
      onRemoved: chromeEvent()
    },
    tabGroups: { update: vi.fn(async () => undefined) },
    scripting: { executeScript: vi.fn(async () => []) },
    debugger: {
      attach: vi.fn(async ({ tabId }: { tabId: number }) => { attached.add(tabId) }),
      detach: vi.fn(async ({ tabId }: { tabId: number }) => { attached.delete(tabId) }),
      sendCommand: vi.fn(async (target: { tabId: number; sessionId?: string }, method: string, params: Record<string, unknown>) => {
        if (!attached.has(target.tabId)) throw new Error('Debugger is not attached to the tab.')
        return await cdp(target, method, params)
      }),
      onEvent: chromeEvent(),
      onDetach: chromeEvent()
    }
  }

  const sent: Array<{ connection: number; message: Record<string, any> }> = []
  const waiters = new Map<string, (message: Record<string, any>) => void>()
  const { createBackend } = await import(backendModule)
  const backend = createBackend({
    chrome,
    userAgent,
    send: (envelope: { connection: number; message: Record<string, any> }) => {
      sent.push(envelope)
      if (envelope.message.id !== undefined) waiters.get(`${envelope.connection}:${envelope.message.id}`)?.(envelope.message)
    }
  })
  let nextId = 1

  function request(connection: number, method: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const id = nextId++
    const response = new Promise<Record<string, any>>((resolve) => waiters.set(`${connection}:${id}`, resolve))
    backend.handleNativeMessage({ connection, message: { jsonrpc: '2.0', id, method, params } })
    return response
  }

  async function call(connection: number, method: string, params: Record<string, unknown> = {}): Promise<any> {
    const response = await request(connection, method, params)
    if (response.error) throw new Error(response.error.message)
    return response.result
  }

  return {
    chrome, backend, tabs, attached, storage, sent, overlayMessages, request, call,
    setCdp(handler: typeof cdp) { cdp = handler },
    events(connection: number) {
      return sent.filter((envelope) => envelope.connection === connection && envelope.message.method === 'onCDPEvent')
        .map((envelope) => envelope.message.params)
    }
  }
}

export function session(sessionId: string, turnId = 'turn-1', extra: Record<string, unknown> = {}) {
  return { session_id: sessionId, turn_id: turnId, ...extra }
}
