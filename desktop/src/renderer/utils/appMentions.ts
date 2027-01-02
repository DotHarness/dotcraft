import { appIdFromMentionPath, appMentionPath, type DesktopApp } from '../../shared/desktopApps'

const APP_MENTION_PATTERN = /\[@([^\]\n]+)\]\((plugin:\/\/computer@[^\s)]+)\)/g
const MAX_RUNNING_RESULTS = 5
const MAX_QUERY_RESULTS = 8

export interface AppMentionSegment {
  type: 'app'
  appId: string
  name: string
}

export function appMentionFromPath(path: string, name: string): AppMentionSegment | null {
  const appId = appIdFromMentionPath(path)
  return appId ? { type: 'app', appId, name } : null
}

export function formatAppMention({ appId, name }: AppMentionSegment): string {
  return `[@${name.replace(/[[\]`\s]+/g, ' ').trim() || appId}](${appMentionPath(appId)})`
}

export function splitAppMentions(text: string): Array<{ type: 'text'; value: string } | AppMentionSegment> {
  const out: Array<{ type: 'text'; value: string } | AppMentionSegment> = []
  let cursor = 0
  for (const match of text.matchAll(APP_MENTION_PATTERN)) {
    const mention = appMentionFromPath(match[2]!, match[1]!)
    if (!mention) continue
    if (match.index > cursor) out.push({ type: 'text', value: text.slice(cursor, match.index) })
    out.push(mention)
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}

export function searchAppMentions(apps: DesktopApp[], query: string): DesktopApp[] {
  const q = query.trim().toLowerCase()
  if (!q) return apps.filter((app) => app.isRunning).slice(0, MAX_RUNNING_RESULTS)
  const rank = (app: DesktopApp): number => {
    const name = app.displayName.toLowerCase()
    const at = name.indexOf(q)
    if (at < 0) return 0
    return (at === 0 ? 4 : /\s/.test(name[at - 1]!) ? 2 : 0) + (app.isRunning ? 1 : 0) + 1
  }
  return apps
    .map((app) => ({ app, score: rank(app) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.app.displayName.localeCompare(b.app.displayName))
    .slice(0, MAX_QUERY_RESULTS)
    .map(({ app }) => app)
}
