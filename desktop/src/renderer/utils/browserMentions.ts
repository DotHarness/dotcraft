import { isBrowserFamily, type BrowserFamily } from '../../shared/chromeSetup'

const MENTION_PREFIX = 'plugin://browser@dotcraft-bundled?'
const MENTION_PATTERN = /\[@([^\]\n]*)\]\((plugin:\/\/[^\s)]+)\)/g
const MAX_TITLE_LENGTH = 80

export const BROWSER_MENTION_NAMES: Record<BrowserFamily, string> = { chrome: 'Chrome', edge: 'Edge' }

export interface BrowserTabMention {
  type: 'browserTab'
  tabId: string
  title: string
  url: string
}

export type BrowserMentionSegment = { type: 'browser'; family: BrowserFamily } | BrowserTabMention

export function browserTabMention(tab: { id: string; title?: string; currentUrl: string }): BrowserTabMention {
  const clean = (text: string): string => Array.from(text.replace(/[[\]`\s]+/g, ' ').trim()).slice(0, MAX_TITLE_LENGTH).join('')
  return { type: 'browserTab', tabId: tab.id, title: clean(tab.title ?? '') || clean(tab.currentUrl), url: tab.currentUrl }
}

export function browserMentionName(mention: BrowserMentionSegment): string {
  return mention.type === 'browser' ? BROWSER_MENTION_NAMES[mention.family] : mention.title
}

export function browserMentionPath(mention: BrowserMentionSegment): string {
  const query: Record<string, string> = mention.type === 'browser'
    ? { browserFamily: mention.family }
    : { browserTab: mention.tabId, url: mention.url }
  return MENTION_PREFIX + new URLSearchParams(query).toString()
}

export function browserMentionFromPath(path: string, name: string): BrowserMentionSegment | null {
  if (!path.startsWith(MENTION_PREFIX)) return null
  const query = new URLSearchParams(path.slice(MENTION_PREFIX.length))
  const family = query.get('browserFamily')
  if (isBrowserFamily(family)) return { type: 'browser', family }
  const tabId = query.get('browserTab')
  const url = query.get('url')
  return tabId && url && URL.canParse(url) ? { type: 'browserTab', tabId, title: name, url } : null
}

export function formatBrowserMention(mention: BrowserMentionSegment): string {
  return `[@${browserMentionName(mention)}](${browserMentionPath(mention)})`
}

export function splitBrowserMentions(text: string): Array<{ type: 'text'; value: string } | BrowserMentionSegment> {
  const out: Array<{ type: 'text'; value: string } | BrowserMentionSegment> = []
  let cursor = 0
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const mention = browserMentionFromPath(match[2]!, match[1]!)
    if (!mention) continue
    if (match.index > cursor) out.push({ type: 'text', value: text.slice(cursor, match.index) })
    out.push(mention)
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}
