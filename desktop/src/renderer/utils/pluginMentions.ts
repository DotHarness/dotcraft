import { appIdFromMentionPath } from '../../shared/desktopApps'
import type { PluginEntry } from '../stores/pluginStore'
import { pluginSourceLabel, pluginSubtitle, pluginTitle } from '../components/plugins/PluginCatalogItem'
import { browserMentionFromPath } from './browserMentions'
import { fuzzyScore } from './fuzzyMatch'

const PLUGIN_MENTION_PREFIX = 'plugin://'
const PLUGIN_MENTION_PATTERN = /\[@([^\]\n]+)\]\((plugin:\/\/[^\s)]+)\)/g

export type PluginMentionSegment = { type: 'plugin'; pluginKey: string; name: string }

export function pluginMentionPath(pluginKey: string): string {
  return `${PLUGIN_MENTION_PREFIX}${pluginKey}`
}

export function pluginKeyFromMentionPath(path: string): string | null {
  if (!path.startsWith(PLUGIN_MENTION_PREFIX)) return null
  if (browserMentionFromPath(path, '') !== null || appIdFromMentionPath(path) !== null) return null
  const key = path.slice(PLUGIN_MENTION_PREFIX.length).split('?', 2)[0]?.trim() ?? ''
  return key.length > 0 ? key : null
}

export function formatPluginMention(name: string, pluginKey: string): string {
  const safeName = name.replace(/[\]\r\n]/g, ' ').trim() || pluginKey
  return `[@${safeName}](${pluginMentionPath(pluginKey)})`
}

export function splitPluginMentions(
  text: string
): Array<{ type: 'text'; value: string } | PluginMentionSegment> {
  const out: Array<{ type: 'text'; value: string } | PluginMentionSegment> = []
  let cursor = 0
  for (const match of text.matchAll(PLUGIN_MENTION_PATTERN)) {
    const path = match[2]!
    const pluginKey = pluginKeyFromMentionPath(path)
    if (!pluginKey) continue
    if (match.index > cursor) out.push({ type: 'text', value: text.slice(cursor, match.index) })
    out.push({ type: 'plugin', pluginKey, name: match[1]! })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}

export function searchPluginMentions(plugins: PluginEntry[], query: string): PluginEntry[] {
  const trimmed = query.trim()
  if (!trimmed) {
    return [...plugins].sort((a, b) => pluginTitle(a).localeCompare(pluginTitle(b)))
  }

  return plugins
    .map((plugin) => {
      const title = pluginTitle(plugin)
      const subtitle = pluginSubtitle(plugin)
      const source = pluginSourceLabel(plugin)
      const primary = Math.max(
        fuzzyScore(title, trimmed),
        fuzzyScore(plugin.id, trimmed),
        fuzzyScore(plugin.key, trimmed)
      )
      const secondary = Math.max(
        subtitle ? fuzzyScore(subtitle, trimmed) : 0,
        source ? fuzzyScore(source, trimmed) : 0
      )
      return { plugin, title, primary, secondary }
    })
    .filter(({ primary, secondary }) => primary > 0 || secondary > 0)
    .sort((a, b) => b.primary - a.primary || b.secondary - a.secondary || a.title.localeCompare(b.title))
    .map(({ plugin }) => plugin)
}
