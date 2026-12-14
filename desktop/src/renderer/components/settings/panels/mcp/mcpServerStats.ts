import type { AppLocale } from '../../../../../shared/locales'
import type {
  McpRuntimeToolWire,
  McpServerConfigWire,
  McpServerStatusWire,
  McpStartupStat
} from '../../../../stores/mcpStore'

type Translate = (key: string, vars?: Record<string, string | number>) => string

export interface McpServerStatsPresentation {
  text: string
  tooltip: string
}

const textEncoder = new TextEncoder()

export function formatStartupDuration(durationMs: number): string {
  const safe = Math.max(0, Math.round(durationMs))
  if (safe < 1000) return `${safe}ms`
  if (safe < 60_000) {
    const seconds = (safe / 1000).toFixed(1).replace(/\.0$/, '')
    return `${seconds}s`
  }
  const minutes = Math.floor(safe / 60_000)
  const remainderSeconds = Math.round((safe % 60_000) / 1000)
  return remainderSeconds > 0 ? `${minutes}m ${remainderSeconds}s` : `${minutes}m`
}

export function estimateToolsTokens(tools?: Record<string, McpRuntimeToolWire> | null): number | null {
  if (!tools) return null
  const entries = Object.values(tools)
  if (entries.length === 0) return null
  let totalBytes = 0
  for (const tool of entries) {
    totalBytes += textEncoder.encode(JSON.stringify(tool)).length
  }
  return Math.max(1, Math.ceil(totalBytes / 4))
}

export function formatCompactTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens)
  if (tokens < 1_000_000) {
    const thousands = (tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1).replace(/\.0$/, '')
    return `${thousands}K`
  }
  const millions = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')
  return `${millions}M`
}

function formatMeasuredDate(receivedAtMs: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(new Date(receivedAtMs))
}

export function buildMcpServerStats(
  server: McpServerConfigWire,
  status: McpServerStatusWire | undefined,
  stat: McpStartupStat | undefined,
  pluginManaged: boolean,
  locale: AppLocale,
  t: Translate
): McpServerStatsPresentation | null {
  if (!server.enabled || status?.startupState === 'disabled') {
    return null
  }

  const parts: string[] = []
  const pluginLabel = pluginManaged ? server.origin?.pluginDisplayName || server.origin?.pluginId : null
  if (pluginLabel && pluginLabel.trim().toLowerCase() !== server.name.trim().toLowerCase()) {
    parts.push(pluginLabel)
  }

  const measured = stat
    && (stat.originKind == null || stat.originKind === server.origin?.kind)
    && (stat.pluginId == null || stat.pluginId === server.origin?.pluginId)
    && (stat.transport == null || stat.transport === server.transport)
  if (measured) {
    const key = stat.status === 'failed' ? 'settings.mcp.stats.startupFailedAfter' : 'settings.mcp.stats.startup'
    parts.push(t(key, { time: formatStartupDuration(stat.durationMs) }))
  } else {
    parts.push(t('settings.mcp.stats.noStartup'))
  }

  const toolCount = typeof status?.toolCount === 'number'
    ? status.toolCount
    : status?.tools
      ? Object.keys(status.tools).length
      : null
  const toolsUnavailable = !status
    || status.startupState !== 'ready'
    || (status.authStatus === 'notLoggedIn' && (toolCount ?? 0) === 0)

  if (toolsUnavailable) {
    parts.push(t('settings.mcp.stats.toolsUnavailable'))
  } else if ((toolCount ?? 0) === 0) {
    parts.push(t('settings.mcp.stats.noTools'))
  } else {
    const count = toolCount ?? 0
    const estimatedTokens = estimateToolsTokens(status.tools)
    if (estimatedTokens != null) {
      parts.push(
        t(
          count === 1 ? 'settings.mcp.stats.toolWithTokens' : 'settings.mcp.stats.toolsWithTokens',
          { count, tokens: formatCompactTokens(estimatedTokens) }
        )
      )
    } else {
      parts.push(t('settings.mcp.toolsCount', { count }))
    }
  }

  const tooltip = measured
    ? t('settings.mcp.stats.tooltipMeasured', { date: formatMeasuredDate(stat.receivedAtMs, locale) })
    : t('settings.mcp.stats.tooltipUnmeasured')

  return {
    text: parts.join(' · '),
    tooltip
  }
}
