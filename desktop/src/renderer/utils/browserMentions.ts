import { isBrowserFamily, type BrowserFamily } from '../../shared/chromeSetup'

const PLUGIN_KEY = 'browser@dotcraft-bundled'
const MENTION_PATTERN = /\[@[^\]\n]*\]\((plugin:\/\/[^\s)]+)\)/g

export const BROWSER_MENTION_NAMES: Record<BrowserFamily, string> = { chrome: 'Chrome', edge: 'Edge' }

export type BrowserMentionSegment = { type: 'browser'; family: BrowserFamily }

export function browserMentionPath(family: BrowserFamily): string {
  return `plugin://${PLUGIN_KEY}?browserFamily=${family}`
}

export function browserFamilyFromMentionPath(path: string): BrowserFamily | null {
  const prefix = `plugin://${PLUGIN_KEY}?`
  if (!path.startsWith(prefix)) return null
  const family = new URLSearchParams(path.slice(prefix.length)).get('browserFamily')
  return isBrowserFamily(family) ? family : null
}

export function formatBrowserMention(family: BrowserFamily): string {
  return `[@${BROWSER_MENTION_NAMES[family]}](${browserMentionPath(family)})`
}

export function splitBrowserMentions(text: string): Array<{ type: 'text'; value: string } | BrowserMentionSegment> {
  const out: Array<{ type: 'text'; value: string } | BrowserMentionSegment> = []
  let cursor = 0
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const family = browserFamilyFromMentionPath(match[1]!)
    if (!family) continue
    if (match.index > cursor) out.push({ type: 'text', value: text.slice(cursor, match.index) })
    out.push({ type: 'browser', family })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}
