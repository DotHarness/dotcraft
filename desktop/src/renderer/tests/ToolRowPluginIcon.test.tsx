// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { ToolRowPluginIcon } from '../components/conversation/ToolRowPluginIcon'
import { BrowserCursorGlyph } from '../components/ui/BrowserCursorGlyph'
import { BROWSER_LOGO_URLS } from '../components/ui/browserLogos'
import { useLinkPreferencesStore } from '../stores/linkPreferencesStore'
import { usePluginStore } from '../stores/pluginStore'
import type { ConversationItem } from '../types/conversation'

function makeBrowserReplItem(
  structuredResult: Record<string, unknown>,
  overrides: Partial<ConversationItem> = {}
): ConversationItem {
  return {
    id: 'repl-1',
    type: 'mcpToolCall',
    status: 'completed',
    toolName: 'NodeReplJs',
    source: { kind: 'Mcp', sourceId: 'node_repl', sourceToolId: 'NodeReplJs' },
    structuredResult: { surface: 'browser', ...structuredResult },
    createdAt: new Date().toISOString(),
    ...overrides
  }
}

describe('ToolRowPluginIcon browser icon hierarchy', () => {
  beforeEach(() => {
    usePluginStore.setState({ plugins: [] })
    useLinkPreferencesStore.setState({ preferences: { web: 'inAppBrowser', local: 'inAppBrowser', favicons: true } })
  })

  it('prefers the page favicon for a succeeded browser call, hides the browser logo after load, and falls back on error', () => {
    const item = makeBrowserReplItem({
      browserBackend: 'extension',
      browserFamily: 'edge',
      pageUrl: 'https://docs.example.com/dashboard'
    })
    const { container } = render(<ToolRowPluginIcon item={item} fallback={{ icon: BrowserCursorGlyph }} />)

    const imgs = container.querySelectorAll('img')
    expect(imgs).toHaveLength(2)
    expect(imgs[0]?.getAttribute('src')).toBe(BROWSER_LOGO_URLS.edge)
    expect(imgs[1]?.getAttribute('src')).toContain('docs.example.com')

    fireEvent.load(imgs[1]!)
    const afterLoad = container.querySelectorAll('img')
    expect(afterLoad).toHaveLength(1)
    expect(afterLoad[0]?.getAttribute('src')).toContain('docs.example.com')

    fireEvent.error(afterLoad[0]!)
    const afterError = container.querySelectorAll('img')
    expect(afterError).toHaveLength(1)
    expect(afterError[0]?.getAttribute('src')).toBe(BROWSER_LOGO_URLS.edge)
  })

  it('shows the external browser logo when the call failed or has no pageUrl', () => {
    const failed = makeBrowserReplItem({
      browserBackend: 'extension',
      browserFamily: 'edge',
      pageUrl: 'https://store.example.com/'
    }, { success: false })
    const noUrl = makeBrowserReplItem({
      browserBackend: 'extension',
      browserFamily: 'chrome'
    })

    const first = render(<ToolRowPluginIcon item={failed} fallback={{ icon: BrowserCursorGlyph }} />)
    expect(first.container.querySelectorAll('img')).toHaveLength(1)
    expect(first.container.querySelector('img')?.getAttribute('src')).toBe(BROWSER_LOGO_URLS.edge)

    const second = render(<ToolRowPluginIcon item={noUrl} fallback={{ icon: BrowserCursorGlyph }} />)
    expect(second.container.querySelectorAll('img')).toHaveLength(1)
    expect(second.container.querySelector('img')?.getAttribute('src')).toBe(BROWSER_LOGO_URLS.chrome)
  })

  it('falls back to the dedicated browser cursor glyph for in-app browser calls without a public pageUrl', () => {
    const item = makeBrowserReplItem({
      browserBackend: 'iab',
      pageUrl: 'http://localhost:5173/'
    })
    const { container } = render(<ToolRowPluginIcon item={item} fallback={{ icon: BrowserCursorGlyph }} />)

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
