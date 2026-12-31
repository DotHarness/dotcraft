import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))
vi.mock('../browserSessionPolicy', () => ({
  bindBrowserPageSession: vi.fn(),
  browserPageAuthority: () => ({ kind: 'local-preview', allowFileScheme: false }),
  browserSessionKind: (url: string) => url.startsWith('dotcraft-viewer:') ? 'local-preview' : 'website'
}))

import { BrowserGuestNavigation } from '../browserGuestNavigation'

const PAGE = 'dotcraft-viewer://workspace/site/index.html'

function guest(singlePage: boolean): { navigate: (url: string) => boolean; opened: () => string[] } {
  const emit = vi.fn()
  const page = Object.assign(new EventEmitter(), { getURL: () => PAGE, setWindowOpenHandler: vi.fn() })
  new BrowserGuestNavigation(emit, () => true).bind({} as never, { tabId: 'tab', page, authPopups: new Set(), singlePage } as never)
  return {
    navigate: (url) => {
      const event = { preventDefault: vi.fn() }
      page.emit('will-navigate', event, url)
      return event.preventDefault.mock.calls.length === 0
    },
    opened: () => emit.mock.calls.filter(([, payload]) => payload.type === 'request-new-tab').map(([, payload]) => payload.url)
  }
}

describe('single-page guest navigation', () => {
  it('stays on its document and hands other pages out', () => {
    const { navigate, opened } = guest(true)
    expect(navigate(`${PAGE}?tab=2#top`)).toBe(true)
    expect(navigate('dotcraft-viewer://workspace/site/about.html')).toBe(false)
    expect(navigate('https://example.com/')).toBe(false)
    expect(opened()).toEqual(['dotcraft-viewer://workspace/site/about.html', 'https://example.com/'])
  })

  it('follows local links in an ordinary tab', () => {
    const { navigate, opened } = guest(false)
    expect(navigate('dotcraft-viewer://workspace/site/about.html')).toBe(true)
    expect(opened()).toEqual([])
  })
})
