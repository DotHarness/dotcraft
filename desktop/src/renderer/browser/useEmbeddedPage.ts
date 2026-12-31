import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { raiseBrowserGuest } from './browserGuestHost'

export type EmbeddedPageState = 'loading' | 'ready' | 'failed'

export interface EmbeddedPageOptions {
  workspacePath: string
  projectKey?: string
  resolveUrl: () => Promise<string>
  onOpenLink: (url: string) => void
  visible?: boolean
  raised?: boolean
  singlePage?: boolean
  onPageShown?: (body: HTMLElement | null) => void
}

export function useEmbeddedPage(body: RefObject<HTMLElement | null>, {
  workspacePath, projectKey, resolveUrl, onOpenLink, visible = true, raised = false, singlePage = false, onPageShown
}: EmbeddedPageOptions): {
  tabId: string | null
  state: EmbeddedPageState
  reload: () => void
} {
  const [tabId, setTabId] = useState<string | null>(null)
  const [state, setState] = useState<EmbeddedPageState>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const { browser } = window.api.workspace.viewer
    const id = `preview-page:${crypto.randomUUID()}`
    const lower = raised ? raiseBrowserGuest(id) : undefined
    let disposed = false
    let failed = false
    setState('loading')
    const stopListening = browser.onEvent((event) => {
      if (event.tabId !== id) return
      if (event.type === 'did-start-loading') failed = false
      else if (event.type === 'did-stop-loading' && !failed) setState('ready')
      else if (event.type === 'did-fail-load' || event.type === 'crashed') {
        failed = true
        setState('failed')
      } else if (event.type === 'request-new-tab' && event.url) onOpenLink(event.url)
    })
    void (async () => {
      const initialUrl = await resolveUrl()
      if (disposed) return
      await browser.create({ tabId: id, workspacePath, projectKey, initialUrl, singlePage })
      if (!disposed) setTabId(id)
    })().catch(() => { if (!disposed) setState('failed') })
    return () => {
      disposed = true
      stopListening()
      lower?.()
      setTabId(null)
      void browser.destroy({ tabId: id })
    }
  }, [attempt, onOpenLink, projectKey, raised, resolveUrl, singlePage, workspacePath])

  useLayoutEffect(() => {
    const element = body.current
    if (!tabId || !element) return
    const { browser } = window.api.workspace.viewer
    const place = (): void => {
      const { left, top, width, height } = element.getBoundingClientRect()
      const shown = visible && state === 'ready' && width > 1 && height > 1
      if (shown) {
        void browser.setBounds({ tabId, x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) })
      }
      void browser.setVisible({ tabId, visible: shown })
      onPageShown?.(shown ? element : null)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    const panel = element.closest('[data-detail-panel-viewport]')
    if (panel) observer.observe(panel)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      onPageShown?.(null)
    }
  }, [body, onPageShown, state, tabId, visible])

  const reload = useCallback(() => {
    if (state !== 'ready' || !tabId) {
      setAttempt((value) => value + 1)
      return
    }
    void resolveUrl().then(
      () => window.api.workspace.viewer.browser.reload({ tabId }),
      () => setState('failed')
    )
  }, [resolveUrl, state, tabId])

  return { tabId, state, reload }
}
