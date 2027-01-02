import { isBrowserFamily, type BrowserFamily } from '../../shared/chromeSetup'
import { translate, type AppLocale } from '../../shared/locales'
import { BROWSER_LOGO_URLS } from '../components/ui/browserLogos'
import type { ConversationItem } from '../types/conversation'
import type { ToolKindSource } from './toolKind'
import { isWebUrl, siteFaviconUrl } from './webLinks'

const TITLE_LIMIT = 80

const BROWSER_SHORT_NAMES: Readonly<Record<BrowserFamily, string>> = {
  chrome: 'Chrome',
  edge: 'Edge'
}

export type NodeReplSurface = 'browser' | 'computer'
export type NodeReplBrowserBackend = 'iab' | 'extension'

export interface NodeReplBrowserMetadata {
  backend: NodeReplBrowserBackend | null
  browserFamily: BrowserFamily | null
  pageUrl: string | null
}

export interface NodeReplBrowserIcon {
  faviconUrl: string | null
  browserLogoUrl: string | null
}

type NodeReplSource = ToolKindSource & Partial<Pick<
  ConversationItem,
  'structuredResult' | 'type' | 'pluginNamespace' | 'executionStatus' | 'success'
>>

export function isNodeReplToolCall(item: NodeReplSource): boolean {
  return item.source?.kind === 'Mcp'
    && item.source.sourceId === 'node_repl'
    && (item.source.sourceToolId === 'NodeReplJs' || item.toolName === 'NodeReplJs')
}

export function getNodeReplSurface(item: NodeReplSource): NodeReplSurface | null {
  if (!isNodeReplToolCall(item)) return null
  const result = item.structuredResult as { surface?: unknown } | null | undefined
  if (result?.surface === 'computer' || result?.surface === 'browser') {
    return result.surface
  }
  return null
}

export function getNodeReplBrowserMetadata(item: NodeReplSource): NodeReplBrowserMetadata | null {
  if (getNodeReplSurface(item) !== 'browser') return null
  const result = item.structuredResult as {
    browserBackend?: unknown
    browserFamily?: unknown
    pageUrl?: unknown
  } | null | undefined
  const backend = result?.browserBackend === 'iab' || result?.browserBackend === 'extension'
    ? result.browserBackend
    : null
  const browserFamily = backend !== 'iab' && isBrowserFamily(result?.browserFamily)
    ? result.browserFamily
    : null
  const rawUrl = typeof result?.pageUrl === 'string' ? result.pageUrl.trim() : ''
  const pageUrl = rawUrl && isWebUrl(rawUrl) ? rawUrl : null
  return { backend, browserFamily, pageUrl }
}

export function computerUseBrowserFamily(items: readonly NodeReplSource[]): BrowserFamily | null {
  for (const item of [...items].reverse()) {
    if (getNodeReplSurface(item) !== 'computer') continue
    const family = (item.structuredResult as { browserFamily?: unknown }).browserFamily
    if (isBrowserFamily(family)) return family
  }
  return null
}

function isNodeReplCallFailed(item: NodeReplSource): boolean {
  return item.success === false
    || item.executionStatus === 'failed'
    || item.executionStatus === 'cancelled'
}

function safeSiteFaviconUrl(url: string): string | null {
  try {
    return siteFaviconUrl(url)
  } catch {
    return null
  }
}

export function resolveNodeReplBrowserIcon(
  item: NodeReplSource,
  options: { live?: boolean; faviconsEnabled?: boolean } = {}
): NodeReplBrowserIcon | null {
  const meta = getNodeReplBrowserMetadata(item)
  if (!meta) return null
  const failed = isNodeReplCallFailed(item)
  const faviconsEnabled = options.faviconsEnabled !== false
  const faviconUrl = !options.live && !failed && faviconsEnabled && meta.pageUrl
    ? safeSiteFaviconUrl(meta.pageUrl)
    : null
  const browserLogoUrl = meta.browserFamily ? BROWSER_LOGO_URLS[meta.browserFamily] : null
  return { faviconUrl, browserLogoUrl }
}

export function resolveNodeReplGroupBrowserFamily(items: readonly NodeReplSource[]): BrowserFamily | null {
  const families = new Set<BrowserFamily>()
  for (const item of items) {
    const meta = getNodeReplBrowserMetadata(item)
    if (!meta) continue
    if (meta.backend === 'iab') return null
    if (meta.browserFamily) families.add(meta.browserFamily)
  }
  return families.size === 1 ? [...families][0]! : null
}

export function normalizeNodeReplTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const title = value.trim().replace(/\s+/g, ' ')
  if (!title) return null
  return title.length > TITLE_LIMIT ? `${title.slice(0, TITLE_LIMIT)}…` : title
}

export function formatNodeReplSurfaceLabel(
  surface: NodeReplSurface | null,
  locale: AppLocale,
  browserFamily?: BrowserFamily | null
): string {
  switch (surface) {
    case 'browser':
      return browserFamily
        ? translate(locale, 'toolCall.nodeRepl.usedNamedBrowser', { browser: BROWSER_SHORT_NAMES[browserFamily] })
        : translate(locale, 'toolCall.nodeRepl.usedBrowser')
    case 'computer': return translate(locale, 'toolCall.nodeRepl.usedComputer')
    default: return translate(locale, 'toolCall.nodeRepl.ranJavaScript')
  }
}

export function formatNodeReplLabel(item: NodeReplSource, title: unknown, locale: AppLocale): string {
  const browserFamily = getNodeReplBrowserMetadata(item)?.browserFamily
  return normalizeNodeReplTitle(title) ?? formatNodeReplSurfaceLabel(getNodeReplSurface(item), locale, browserFamily)
}
