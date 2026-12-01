import { BrowserUseBackendError } from '../browserUseBackendServer'
import { domSnapshot } from './snapshot'
import type { EngineLogEntry, EngineTabState, PageTab } from './pageTab'

const CONSOLE_LEVELS: Record<string, string> = { debug: 'debug', warning: 'warn', error: 'error', assert: 'error' }
const MAX_DEV_LOGS = 500

function consoleText(args: unknown): string {
  if (!Array.isArray(args)) return ''
  return args.map((arg) => {
    const item = arg as { value?: unknown; description?: unknown; unserializableValue?: unknown }
    if (item.value !== undefined) return typeof item.value === 'string' ? item.value : JSON.stringify(item.value)
    return String(item.unserializableValue ?? item.description ?? '')
  }).join(' ')
}

// Enabling the runtime domain replays the current document's earlier messages, so a re-enable after a detach must not record them twice.
export function recordConsoleEvent(state: EngineTabState, method: string, params: Record<string, unknown>): void {
  let entry: Pick<EngineLogEntry, 'level' | 'message'> | null = null
  if (method === 'Runtime.consoleAPICalled') {
    entry = { level: CONSOLE_LEVELS[String(params.type)] ?? 'info', message: consoleText(params.args) }
  } else if (method === 'Runtime.exceptionThrown') {
    const details = (params.exceptionDetails ?? {}) as { text?: unknown; exception?: { description?: unknown } }
    const message = [details.text, details.exception?.description].filter((part) => typeof part === 'string' && part).join(' ')
    entry = { level: 'error', message }
  }
  if (!entry) return
  const timestamp = typeof params.timestamp === 'number' && Number.isFinite(params.timestamp) ? params.timestamp : undefined
  if (timestamp !== undefined) {
    const key = `${method}:${timestamp}:${entry.message}`
    if (state.loggedEvents.has(key)) return
    state.loggedEvents.add(key)
  }
  state.logs.push({ ...entry, timestamp: new Date(timestamp ?? Date.now()).toISOString(), url: state.url })
}

export function devLogs(tab: PageTab, params: Record<string, unknown>): { logs: EngineLogEntry[] } {
  const filter = typeof params.filter === 'string' && params.filter.trim() ? params.filter.trim() : undefined
  const levels = Array.isArray(params.levels)
    ? params.levels.filter((level): level is string => typeof level === 'string')
    : undefined
  const requested = typeof params.limit === 'number' && Number.isFinite(params.limit)
    ? Math.max(1, Math.floor(params.limit))
    : undefined
  let entries = [...tab.state.logs]
  if (filter) entries = entries.filter((entry) => entry.message.includes(filter))
  if (levels?.length) {
    const wanted = new Set(levels.map((level) => level.toLowerCase()))
    entries = entries.filter((entry) => wanted.has(entry.level.toLowerCase()))
  }
  const limit = Math.max(1, Math.min(requested ?? entries.length, MAX_DEV_LOGS))
  return { logs: entries.slice(-limit) }
}

export async function evaluatePageContent(tab: PageTab, contentType: 'html' | 'text'): Promise<string> {
  const expression = contentType === 'html'
    ? 'document.documentElement ? document.documentElement.outerHTML : ""'
    : 'document.body ? document.body.innerText : (document.documentElement ? document.documentElement.innerText : "")'
  return await tab.executeJavaScript<string>(expression, `tabs_content.${contentType}`, false)
}

export function tabsContentType(params: Record<string, unknown>): 'html' | 'text' | 'domSnapshot' {
  const raw = params.content_type ?? params.contentType
  const contentType = typeof raw === 'string' && raw.trim() ? raw.trim() : 'text'
  if (contentType !== 'html' && contentType !== 'text' && contentType !== 'domSnapshot') {
    throw BrowserUseBackendError.invalidArgument(`Unsupported tabs_content content_type: ${contentType}`)
  }
  return contentType
}

export async function tabsContent(
  params: Record<string, unknown>,
  openTab: (url: string) => Promise<PageTab>,
  closeTab: (tab: PageTab) => Promise<void>
): Promise<{ results: Array<{ url: string; title: string | null; content: string | null }> }> {
  if (!Array.isArray(params.urls)) throw BrowserUseBackendError.invalidArgument('tabs_content requires urls.')
  const contentType = tabsContentType(params)
  const results: Array<{ url: string; title: string | null; content: string | null }> = []
  for (const rawUrl of params.urls) {
    const url = typeof rawUrl === 'string' ? rawUrl : ''
    if (!url) {
      results.push({ url: '', title: null, content: null })
      continue
    }
    let tab: PageTab | null = null
    try {
      tab = await openTab(url)
      const content = contentType === 'domSnapshot' ? await domSnapshot(tab) : await evaluatePageContent(tab, contentType)
      const snapshot = await tab.snapshot()
      results.push({ url: snapshot.url || 'about:blank', title: snapshot.title, content })
    } catch (error) {
      if (error instanceof BrowserUseBackendError && error.message.startsWith('ResultTooLarge:')) throw error
      if (error instanceof Error && error.message.startsWith('BridgeDisconnected:')) throw error
      results.push({ url, title: null, content: null })
    } finally {
      if (tab) await closeTab(tab).catch(() => {})
    }
  }
  return { results }
}
