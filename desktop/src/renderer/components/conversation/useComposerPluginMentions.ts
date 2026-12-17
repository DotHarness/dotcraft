import { useCallback, useMemo, type RefObject } from 'react'
import { useConnectionStore } from '../../stores/connectionStore'
import { usePluginStore, type PluginEntry } from '../../stores/pluginStore'
import { isChannelOnlyPlugin } from '../channels/channelPluginModel'
import { pluginTitle } from '../plugins/PluginCatalogItem'
import type { RichInputAreaHandle } from './RichInputArea'

export interface PluginMentionSource {
  plugins: PluginEntry[]
  load: () => void
  onSelect: (plugin: PluginEntry) => void
}

export function useComposerPluginMentions(
  richRef: RefObject<RichInputAreaHandle | null>
): PluginMentionSource | undefined {
  const pluginManagement = useConnectionStore((s) => s.capabilities?.pluginManagement === true)
  const plugins = usePluginStore((s) => s.plugins)
  const catalogStatus = usePluginStore((s) => s.catalogStatus)
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins)

  const mentionable = useMemo(
    () => plugins.filter((plugin) => plugin.installed && plugin.enabled && !isChannelOnlyPlugin(plugin) && plugin.id !== 'browser'),
    [plugins]
  )

  const load = useCallback(() => {
    if (pluginManagement && catalogStatus === 'pending' && plugins.length === 0) {
      void fetchPlugins()
    }
  }, [catalogStatus, fetchPlugins, pluginManagement, plugins.length])

  return useMemo(() => {
    if (!pluginManagement && mentionable.length === 0) return undefined
    return {
      plugins: mentionable,
      load,
      onSelect: (plugin) => richRef.current?.insertPluginTag(plugin.key, pluginTitle(plugin))
    }
  }, [load, mentionable, pluginManagement, richRef])
}
