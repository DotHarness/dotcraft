import { useCallback, useMemo, useState, type RefObject } from 'react'
import { BROWSER_FAMILIES, type BrowserFamily } from '../../../shared/chromeSetup'
import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import type { BrowserViewerTab } from '../../../shared/viewer/types'
import { useBrowserControlStore } from '../../stores/browserControlStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { findPluginEntry, usePluginStore } from '../../stores/pluginStore'
import type { BrowserMentionSegment } from '../../utils/browserMentions'
import { openPageTabs } from '../detail/viewers/browserAddressSuggestions'
import type { RichInputAreaHandle } from './RichInputArea'

export interface BrowserMentionSource {
  browsers: BrowserFamily[]
  tabs: BrowserViewerTab[]
  load: () => void
  onSelect: (mention: BrowserMentionSegment) => void
}

export function useComposerBrowserMentions(
  threadId: string | null,
  projectId: string,
  richRef: RefObject<RichInputAreaHandle | null>
): BrowserMentionSource | undefined {
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const pluginReady = usePluginStore((s) => {
    const plugin = findPluginEntry(s.plugins, 'browser')
    return plugin?.installed === true && plugin.enabled
  })
  const setup = useBrowserControlStore((s) => s.setup)
  const mentionsOff = useBrowserControlStore((s) => s.mentionsOff)
  const ensureSetup = useBrowserControlStore((s) => s.ensureSetup)
  const [tabs, setTabs] = useState<BrowserViewerTab[]>([])

  const load = useCallback(() => {
    ensureSetup()
    const panel = useDetailPanelStore.getState()
    const scopeId = threadId ?? panel.welcomeScopeId
    setTabs(scopeId ? openPageTabs(panel.getThreadState(scopeId, threadId ? normalizeWorkspaceProjectKey(projectId) : undefined).tabs) : [])
  }, [ensureSetup, projectId, threadId])

  return useMemo(() => {
    if (remoteWorkspaceActive || !pluginReady) return undefined
    return {
      browsers: BROWSER_FAMILIES.filter((family) => setup?.[family]?.installed.ok === true && mentionsOff[family] !== false),
      tabs,
      load,
      onSelect: (mention) => richRef.current?.insertBrowserTag(mention)
    }
  }, [load, mentionsOff, pluginReady, remoteWorkspaceActive, richRef, setup, tabs])
}
