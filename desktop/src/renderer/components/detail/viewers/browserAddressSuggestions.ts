import { resolveAddressInput, webSearchUrl } from '../../../../shared/viewer/browserAddress'
import type { BrowserVisitedPage } from '../../../../shared/viewer/browserFeedback'
import type { BrowserViewerTab, ViewerTab } from '../../../../shared/viewer/types'

const MAX_TABS = 3

export type AddressSuggestion =
  | { kind: 'tab'; key: string; tabId: string; title: string; url: string; faviconDataUrl?: string }
  | { kind: 'page'; key: string; title: string; url: string; faviconDataUrl?: string }
  | { kind: 'search'; key: string; query: string; url: string }

export function openPageTabs(tabs: readonly ViewerTab[]): BrowserViewerTab[] {
  return tabs.filter((tab): tab is BrowserViewerTab =>
    tab.kind === 'browser' && tab.currentUrl !== '' && !/^(?:about|data):/i.test(tab.currentUrl))
}

export function matchPageTabs(tabs: readonly BrowserViewerTab[], query: string): BrowserViewerTab[] {
  const words = query.trim().toLowerCase().split(/\s+/)
  return tabs.filter(tab => {
    const text = `${tab.title ?? ''} ${tab.currentUrl}`.toLowerCase()
    return words.every(word => text.includes(word))
  })
}

export function addressSuggestions(query: string, tabs: readonly BrowserViewerTab[], pages: readonly BrowserVisitedPage[]): AddressSuggestion[] {
  const typed = query.trim()
  const open = typed ? matchPageTabs(tabs, typed).slice(0, MAX_TABS) : []
  const suggestions: AddressSuggestion[] = open.map(tab => ({
    kind: 'tab', key: `tab:${tab.id}`, tabId: tab.id, title: tab.title || tab.currentUrl, url: tab.currentUrl, faviconDataUrl: tab.faviconDataUrl
  }))
  for (const page of pages) {
    if (open.some(tab => tab.currentUrl === page.url)) continue
    suggestions.push({ kind: 'page', key: `page:${page.url}`, title: page.title || page.url, url: page.url, faviconDataUrl: page.faviconDataUrl })
  }
  const searchUrl = webSearchUrl(typed)
  if (typed && resolveAddressInput(typed) === searchUrl) {
    suggestions.push({ kind: 'search', key: 'search', query: typed, url: searchUrl })
  }
  return suggestions
}
