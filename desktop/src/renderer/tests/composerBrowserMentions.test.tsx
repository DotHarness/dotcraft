import { renderHook } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useComposerBrowserMentions } from '../components/conversation/useComposerBrowserMentions'
import { useBrowserControlStore } from '../stores/browserControlStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { usePluginStore, type PluginEntry } from '../stores/pluginStore'

const initial = useDetailPanelStore.getState()
afterEach(() => {
  useDetailPanelStore.setState(initial, true)
  usePluginStore.setState({ plugins: [] })
})

it('lists the open pages of the chat that owns the composer, leaving out blank tabs', () => {
  usePluginStore.setState({ plugins: [{ id: 'browser', key: 'browser@dotcraft-bundled', installed: true, enabled: true } as PluginEntry] })
  useBrowserControlStore.setState({ ensureSetup: vi.fn() })
  const panel = useDetailPanelStore.getState()
  const open = (threadId: string, url: string) => useDetailPanelStore.getState().openBrowser({ threadId, initialUrl: url, initialLabel: url })
  panel.onWorkspaceSwitched('C:\\Work\\Demo', 'C:\\Work\\Demo')
  panel.onThreadSwitched('thread')
  open('thread', 'https://example.com/')
  open('thread', '')
  open('other', 'https://other.test/')

  // The menu reloads whenever `load` changes, so it reads the hook the same way here.
  const { result } = renderHook(() => {
    const mentions = useComposerBrowserMentions('thread', 'C:\\Work\\Demo', { current: null })
    const load = mentions?.load
    useEffect(() => load?.(), [load])
    return mentions
  })
  expect(result.current!.tabs.map(tab => tab.currentUrl)).toEqual(['https://example.com/'])
})
