import { translate, type AppLocale } from '../../shared/locales'
import type { ToolKind } from './toolKind'

export type WebToolKind = Extract<ToolKind, 'webSearch' | 'webFetch' | 'toolSearch'>

export interface WebSearchResultRow {
  title: string
  url: string
  domain: string
}

export function isWebToolKind(kind: ToolKind | null): kind is WebToolKind {
  return kind === 'webSearch' || kind === 'webFetch' || kind === 'toolSearch'
}

/** Accept string fields only so mistyped values use the generic invocation fallback. */
function getJsonStringField(args: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!args) return undefined
  const v = args[key]
  return typeof v === 'string' ? v : undefined
}

/**
 * Returns null when required string fields are missing or not JSON strings so
 * the caller can use the generic "Called …" label.
 */
export function formatInvocationDisplay(
  kind: WebToolKind,
  args: Record<string, unknown> | undefined,
  locale: AppLocale
): string | null {
  if (kind === 'webSearch') {
    const query = getJsonStringField(args, 'query')
    if (query === undefined) return null
    return translate(locale, 'toolCall.webSearch.invocation', { query })
  }
  if (kind === 'webFetch') {
    const url = getJsonStringField(args, 'url')
    if (url === undefined) return null
    return translate(locale, 'toolCall.webFetch.invocation', { url })
  }
  return translate(locale, 'toolCall.searchTools.loading')
}

/** When true, ToolCallCard uses "Calling …" + toolName; otherwise it shows the standalone sentence. */
export function invocationNeedsCallingPrefix(
  kind: WebToolKind,
  args: Record<string, unknown> | undefined
): boolean {
  return formatInvocationDisplay(kind, args, 'en') === null
}

function peelJsonStringWrapper(parsed: unknown): unknown {
  if (typeof parsed === 'string') {
    try {
      return JSON.parse(parsed) as unknown
    } catch {
      return parsed
    }
  }
  return parsed
}

function hostFromUrl(url: string): string {
  try {
    const u = new URL(url)
    return u.hostname
  } catch {
    const rest = url
      .replace(/^https:\/\//i, '')
      .replace(/^http:\/\//i, '')
      .replace(/^ftp:\/\//i, '')
    const hostPort = rest.split(/[/?#]/)[0] ?? ''
    const host = hostPort.includes('@') ? hostPort.split('@').pop() ?? hostPort : hostPort
    return host
  }
}

export function formatToolSearchCompletedLabel(names: readonly string[] | null, locale: AppLocale): string {
  return translate(locale, names?.length === 0 ? 'toolCall.searchTools.none' : 'toolCall.searchTools.loaded')
}

export function toWebSearchResultRows(entries: readonly unknown[]): WebSearchResultRow[] {
  const rows: WebSearchResultRow[] = []
  for (const item of entries) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const row = item as Record<string, unknown>
    const url = row.url != null ? String(row.url).trim() : ''
    if (!url) continue

    const title = row.title != null ? String(row.title).trim() : ''
    const domain = hostFromUrl(url).replace(/^www\./iu, '')
    rows.push({ title: title || domain || url, url, domain: domain || url })
  }
  return rows
}

function collectToolSearchNames(value: unknown[]): string[] {
  const names: string[] = []
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const obj = item as Record<string, unknown>
    const type = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : ''
    if (type === 'namespace' && Array.isArray(obj.tools)) {
      names.push(...collectToolSearchNames(obj.tools))
      continue
    }
    const name = typeof obj.name === 'string' ? obj.name.trim() : ''
    if (name) names.push(name)
  }
  return names
}

export function extractToolSearchNames(result: string | undefined): string[] | null {
  const trimmed = result?.trim() ?? ''
  if (!trimmed) return null

  try {
    const root = peelJsonStringWrapper(JSON.parse(trimmed) as unknown)
    if (root && typeof root === 'object' && !Array.isArray(root)) {
      const toolsValue = (root as Record<string, unknown>).tools
      if (Array.isArray(toolsValue)) return [...new Set(collectToolSearchNames(toolsValue))]
    }
  } catch {
    // Fall back to text parsing below.
  }

  const lines = trimmed.split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
  if (/^No matching tools found\.?$/i.test(lines[0] ?? '')) return []
  const names = lines
    .filter((line) => line.startsWith('- '))
    .map((line) => /^- ([^\s:]+)/.exec(line)?.[1] ?? '')
    .map((name) => name.slice(name.lastIndexOf('.') + 1))
    .filter((name) => name.length > 0)
  return names.length > 0 ? [...new Set(names)] : null
}
