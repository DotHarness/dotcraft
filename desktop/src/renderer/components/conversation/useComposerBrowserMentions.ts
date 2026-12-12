import { useMemo, type RefObject } from 'react'
import { BROWSER_FAMILIES, type BrowserFamily } from '../../../shared/chromeSetup'
import { useBrowserControlStore } from '../../stores/browserControlStore'
import { useConversationStore } from '../../stores/conversationStore'
import { findPluginEntry, usePluginStore } from '../../stores/pluginStore'
import type { RichInputAreaHandle } from './RichInputArea'

export interface BrowserMentionSource {
  browsers: BrowserFamily[]
  load: () => void
  onSelect: (family: BrowserFamily) => void
}

export function useComposerBrowserMentions(richRef: RefObject<RichInputAreaHandle | null>): BrowserMentionSource | undefined {
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const pluginReady = usePluginStore((s) => {
    const plugin = findPluginEntry(s.plugins, 'browser')
    return plugin?.installed === true && plugin.enabled
  })
  const setup = useBrowserControlStore((s) => s.setup)
  const mentionsOff = useBrowserControlStore((s) => s.mentionsOff)
  const ensureSetup = useBrowserControlStore((s) => s.ensureSetup)

  return useMemo(() => {
    if (remoteWorkspaceActive || !pluginReady) return undefined
    return {
      browsers: BROWSER_FAMILIES.filter((family) => setup?.[family]?.installed.ok === true && mentionsOff[family] !== false),
      load: ensureSetup,
      onSelect: (family) => richRef.current?.insertBrowserTag(family)
    }
  }, [ensureSetup, mentionsOff, pluginReady, remoteWorkspaceActive, richRef, setup])
}
