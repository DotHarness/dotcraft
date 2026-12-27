import { useState, type JSX } from 'react'
import { useLinkPreferencesStore } from '../../stores/linkPreferencesStore'
import type { ConversationItem } from '../../types/conversation'
import type { ToolRowIcon } from '../../utils/toolCallDisplay'
import { useToolPluginIconUrl } from '../../utils/mcpPluginIcon'
import { resolveNodeReplBrowserIcon } from '../../utils/nodeReplToolDisplay'
import { ToolRowGlyph } from './ToolRowGlyph'

export type ToolRowPluginIconItem = Pick<ConversationItem, 'type' | 'source'>
  & Partial<Pick<ConversationItem, 'toolName' | 'structuredResult' | 'executionStatus' | 'success'>>

export function useToolRowImageIconKey(
  item: ToolRowPluginIconItem | null | undefined,
  live = false
): string | null {
  const pluginIconUrl = useToolPluginIconUrl(item)
  const faviconsEnabled = useLinkPreferencesStore((state) => state.preferences.favicons)
  if (pluginIconUrl) return `plugin:${pluginIconUrl}`
  const browserIcon = item ? resolveNodeReplBrowserIcon(item, { live, faviconsEnabled }) : null
  if (browserIcon?.faviconUrl) return `favicon:${browserIcon.faviconUrl}`
  if (browserIcon?.browserLogoUrl) return `browser:${browserIcon.browserLogoUrl}`
  return null
}

export function ToolRowPluginIcon({
  item,
  fallback,
  live
}: {
  item: ToolRowPluginIconItem
  fallback?: ToolRowIcon
  live?: boolean
}): JSX.Element | null {
  const pluginIconUrl = useToolPluginIconUrl(item)
  const faviconsEnabled = useLinkPreferencesStore((state) => state.preferences.favicons)
  const browserIcon = resolveNodeReplBrowserIcon(item, { live, faviconsEnabled })
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (pluginIconUrl && failedSrc !== pluginIconUrl) {
    return (
      <img
        className="dc-tool-row-plugin-icon"
        src={pluginIconUrl}
        alt=""
        draggable={false}
        aria-hidden
        onError={() => setFailedSrc(pluginIconUrl)}
      />
    )
  }

  const tierFallback = browserIcon?.browserLogoUrl
    ? (
      <img
        className="dc-tool-row-plugin-icon"
        src={browserIcon.browserLogoUrl}
        alt=""
        draggable={false}
        aria-hidden
      />
    )
    : fallback
      ? <ToolRowGlyph icon={fallback} live={live} />
      : null

  if (browserIcon?.faviconUrl && failedSrc !== browserIcon.faviconUrl) {
    const loaded = loadedSrc === browserIcon.faviconUrl
    return (
      <span className="dc-tool-row-favicon" aria-hidden>
        {!loaded && tierFallback}
        <img
          className="dc-tool-row-plugin-icon dc-tool-row-favicon-img"
          src={browserIcon.faviconUrl}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          data-loaded={loaded ? 'true' : undefined}
          onLoad={() => setLoadedSrc(browserIcon.faviconUrl)}
          onError={() => setFailedSrc(browserIcon.faviconUrl)}
        />
      </span>
    )
  }

  return tierFallback
}
