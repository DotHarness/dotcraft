import type { ViewerTab } from '../../shared/viewer/types'

export function openTabFavicon(
  panels: ReadonlyMap<string, { tabs: readonly ViewerTab[] }>,
  page: { tabId: string; url: string }
): string | undefined {
  for (const { tabs } of panels.values()) {
    const tab = tabs.find(({ id }) => id === page.tabId)
    if (tab?.kind !== 'browser') continue
    const sameSite = URL.canParse(tab.currentUrl) && new URL(tab.currentUrl).origin === new URL(page.url).origin
    return sameSite ? tab.faviconDataUrl : undefined
  }
  return undefined
}
