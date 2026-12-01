import type { WebContents } from 'electron'

interface ObservedTab {
  disposeListeners?: () => void
}

export function observeBrowserUseTab(tab: ObservedTab, page: WebContents, destroyed: () => void): void {
  if (tab.disposeListeners) return
  const onDestroyed = () => {
    tab.disposeListeners?.()
    destroyed()
  }
  page.once('destroyed', onDestroyed)
  tab.disposeListeners = () => {
    page.off('destroyed', onDestroyed)
    tab.disposeListeners = undefined
  }
}
