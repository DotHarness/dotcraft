import { BrowserUseBackendError } from '../browserUseBackendServer'
import { stringValue, type EngineClipboardEntry, type EngineClipboardItem, type PageTab } from './pageTab'

export async function readClipboardText(tab: PageTab): Promise<string> {
  const text = plainText(tab.state.clipboardItems)
  if (text != null) return text
  return await tab.executeJavaScript<string>(`(() => {
      if (navigator.clipboard?.readText == null) return "";
      return navigator.clipboard.readText();
    })()`, 'clipboard.readText').then(
    (value) => typeof value === 'string' ? value : String(value ?? ''),
    () => ''
  )
}

export async function writeClipboardText(tab: PageTab, text: unknown): Promise<void> {
  if (typeof text !== 'string') throw BrowserUseBackendError.invalidArgument('tab_clipboard_write_text requires text.')
  tab.state.clipboardItems = [{
    entries: [{ mime_type: 'text/plain', text }],
    presentation_style: 'unspecified'
  }]
  await writeNavigatorClipboard(tab, text, 'clipboard.writeText')
}

export async function readClipboard(tab: PageTab): Promise<EngineClipboardItem[]> {
  if (tab.state.clipboardItems.length > 0) {
    return tab.state.clipboardItems.map((item) => ({
      entries: item.entries.map((entry) => ({ ...entry })),
      presentation_style: item.presentation_style
    }))
  }
  const text = await readClipboardText(tab)
  return text ? [{ entries: [{ mime_type: 'text/plain', text }], presentation_style: 'unspecified' }] : []
}

export async function writeClipboard(tab: PageTab, items: unknown): Promise<void> {
  tab.state.clipboardItems = normalizeClipboardItems(items)
  const text = plainText(tab.state.clipboardItems)
  if (text != null) await writeNavigatorClipboard(tab, text, 'clipboard.write')
}

async function writeNavigatorClipboard(tab: PageTab, text: string, operation: string): Promise<void> {
  await tab.executeJavaScript(`(() => {
      if (navigator.clipboard?.writeText == null) return false;
      return navigator.clipboard.writeText(${JSON.stringify(text)}).then(() => true, () => false);
    })()`, operation).catch(() => false)
}

function plainText(items: EngineClipboardItem[]): string | null {
  for (const item of items) {
    for (const entry of item.entries) {
      if (entry.mime_type === 'text/plain' && typeof entry.text === 'string') return entry.text
    }
  }
  return null
}

function normalizeClipboardItems(items: unknown): EngineClipboardItem[] {
  if (!Array.isArray(items)) throw BrowserUseBackendError.invalidArgument('tab_clipboard_write requires items.')
  return items.map((item) => {
    const rawItem = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}
    const entries = Array.isArray(rawItem.entries) ? rawItem.entries.map(normalizeClipboardEntry) : []
    if (entries.length === 0) {
      throw BrowserUseBackendError.invalidArgument('tab_clipboard_write items require at least one entry.')
    }
    const rawStyle = rawItem.presentation_style ?? rawItem.presentationStyle
    const presentationStyle = rawStyle === 'inline' || rawStyle === 'attachment' || rawStyle === 'unspecified'
      ? rawStyle
      : 'unspecified'
    return { entries, presentation_style: presentationStyle }
  })
}

function normalizeClipboardEntry(entry: unknown): EngineClipboardEntry {
  const rawEntry = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : {}
  const mimeType = stringValue(rawEntry.mime_type ?? rawEntry.mimeType).trim()
  if (!mimeType) throw BrowserUseBackendError.invalidArgument('clipboard entry requires mime_type.')
  const text = typeof rawEntry.text === 'string' ? rawEntry.text : undefined
  const base64 = typeof rawEntry.base64 === 'string' ? rawEntry.base64 : undefined
  if ((text == null && base64 == null) || (text != null && base64 != null)) {
    throw BrowserUseBackendError.invalidArgument('clipboard entry must include exactly one of text or base64.')
  }
  return { mime_type: mimeType, ...(text == null ? {} : { text }), ...(base64 == null ? {} : { base64 }) }
}
