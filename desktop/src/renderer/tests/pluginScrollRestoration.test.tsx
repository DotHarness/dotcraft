import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { PluginsView } from '../components/plugins/PluginsView'
import { useConnectionStore } from '../stores/connectionStore'
import { usePluginStore, type PluginEntry } from '../stores/pluginStore'
import { useUIStore } from '../stores/uiStore'
import { attachScrollRestoration, clearSavedScrollPositions } from '../utils/scrollRestoration'
import { installDesktopApiMock } from './desktopApiMock'

function makePlugin(id: string, installed = false): PluginEntry {
  return {
    id,
    key: `${id}@official`,
    displayName: id.toUpperCase(),
    version: '1.0.0',
    description: `Plugin ${id}`,
    enabled: installed,
    installed,
    installable: !installed,
    removable: installed,
    source: installed ? 'userGlobal' : 'marketplace',
    marketplaceName: 'official',
    rootPath: `/plugins/${id}`,
    interface: {
      displayName: id.toUpperCase(),
      shortDescription: `Description for ${id}`,
      category: 'Coding'
    },
    functions: [],
    skills: [],
    mcpServers: [],
    lspServers: []
  }
}

afterEach(() => {
  clearSavedScrollPositions()
  usePluginStore.setState({ plugins: [], marketplaces: [], diagnostics: [], selectedPlugin: null, catalogStatus: 'pending', loading: false, error: null })
  useConnectionStore.setState({ status: 'connected', capabilities: null, connectionEpoch: 1 })
  useUIStore.setState({ pluginCatalogSurface: 'plugins', activeMainView: 'skills' })
})

describe('scrollRestoration', () => {
  it('reapplies target scrollTop as content grows without clobbering saved offset', () => {
    const callbacks: Array<() => void> = []
    class MockResizeObserver {
      constructor(cb: () => void) { callbacks.push(cb) }
      observe = vi.fn()
      disconnect = vi.fn()
    }
    const origRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    try {
      const el = document.createElement('div')
      let maxScroll = 100
      let top = 0
      Object.defineProperty(el, 'scrollTop', {
        get: () => top,
        set: (v: number) => { top = Math.min(maxScroll, Math.max(0, v)) }
      })

      const reported: number[] = []
      const handle = attachScrollRestoration(el, 450, (v) => reported.push(v))
      expect(top).toBe(100)

      el.dispatchEvent(new Event('scroll'))
      expect(reported).toEqual([])

      maxScroll = 600
      callbacks[0]!()
      expect(top).toBe(450)

      top = 520
      el.dispatchEvent(new Event('scroll'))
      expect(reported).toEqual([520])
      handle.dispose()
    } finally {
      globalThis.ResizeObserver = origRO
    }
  })

  it('restores PluginsView browse scroll position after installing a plugin and returning', async () => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) }
    })

    const alpha = makePlugin('alpha', false)
    const beta = makePlugin('beta', false)
    const fetchPlugins = vi.fn(async () => {})
    const installPlugin = vi.fn(async (key: string) => {
      const updated = makePlugin(key.split('@')[0]!, true)
      usePluginStore.setState((state) => ({
        plugins: state.plugins.map((p) => (p.key === key ? updated : p)),
        selectedPlugin: state.selectedPlugin?.key === key ? updated : state.selectedPlugin
      }))
      return { outcome: 'applied' as const, plugin: updated }
    })
    const selectPlugin = vi.fn(async (key: string) => {
      const target = usePluginStore.getState().plugins.find((p) => p.key === key) ?? null
      usePluginStore.setState({ selectedPlugin: target })
    })
    const clearSelection = vi.fn(() => {
      usePluginStore.setState({ selectedPlugin: null })
    })

    useConnectionStore.setState({
      status: 'connected',
      capabilities: { pluginManagement: true, pluginMarketplaces: true } as never,
      connectionEpoch: 1
    })
    usePluginStore.setState({
      plugins: [alpha, beta],
      catalogStatus: 'ready',
      loading: false,
      fetchPlugins,
      installPlugin,
      selectPlugin,
      clearSelection
    })

    render(
      <LocaleProvider>
        <ConfirmDialogHost />
        <PluginsView />
      </LocaleProvider>
    )

    const browseMain = await screen.findByRole('main')
    browseMain.scrollTop = 360
    fireEvent.scroll(browseMain)

    await act(async () => {
      fireEvent.click(screen.getByText('BETA'))
    })
    await waitFor(() => {
      expect(usePluginStore.getState().selectedPlugin?.key).toBe('beta@official')
    })

    const installButtons = screen.getAllByRole('button', { name: 'Install' })
    await act(async () => {
      fireEvent.click(installButtons[0]!)
    })
    expect(installPlugin).toHaveBeenCalledWith('beta@official')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
    })
    await waitFor(() => {
      expect(usePluginStore.getState().selectedPlugin).toBeNull()
    })
    expect(screen.getByRole('main').scrollTop).toBe(360)
  })
})
