import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { BROWSER_DIALOG_TAB_PREFIX } from '../../../shared/viewer/browserHost'
import { useConductorPreviewStore, type PreviewPage } from '../../stores/conductorPreviewStore'
import type { WatchedChat } from '../../stores/sideChatStore'

export type PreviewPageState = 'loading' | 'ready' | 'failed'

const PICTURE_DELAY_MS = 1000

async function pageUrl({ workspacePath, projectId }: WatchedChat, page: PreviewPage): Promise<string> {
  if (page.kind === 'server') return page.url
  const { url } = await window.api.workspace.viewer.toViewerUrl({
    absolutePath: page.path,
    scope: { workspacePath, projectKey: projectId }
  })
  return url
}

export function usePreviewPage(chat: WatchedChat, page: PreviewPage, body: RefObject<HTMLElement | null>): {
  tabId: string | null
  state: PreviewPageState
  reload: () => void
} {
  const [tabId, setTabId] = useState<string | null>(null)
  const [state, setState] = useState<PreviewPageState>('loading')
  const [attempt, setAttempt] = useState(0)
  const [loads, setLoads] = useState(0)

  useEffect(() => {
    const { browser } = window.api.workspace.viewer
    const id = `${BROWSER_DIALOG_TAB_PREFIX}${crypto.randomUUID()}`
    let disposed = false
    let failed = false
    setState('loading')
    const stopListening = browser.onEvent((event) => {
      if (event.tabId !== id) return
      if (event.type === 'did-start-loading') failed = false
      else if (event.type === 'did-stop-loading' && !failed) {
        setState('ready')
        setLoads((value) => value + 1)
      }
      else if (event.type === 'did-fail-load' || event.type === 'crashed') {
        failed = true
        setState('failed')
      } else if (event.type === 'request-new-tab' && event.url && /^https?:/i.test(event.url)) {
        void window.api.shell.openExternal(event.url)
      }
    })
    void (async () => {
      const initialUrl = await pageUrl(chat, page)
      if (disposed) return
      await browser.create({ tabId: id, workspacePath: chat.workspacePath, projectKey: chat.projectId, initialUrl })
      if (!disposed) setTabId(id)
    })().catch(() => { if (!disposed) setState('failed') })
    return () => {
      disposed = true
      stopListening()
      setTabId(null)
      void browser.destroy({ tabId: id })
    }
  }, [attempt, chat, page])

  useLayoutEffect(() => {
    const element = body.current
    if (!tabId || !element) return
    const { browser } = window.api.workspace.viewer
    const place = (): void => {
      const { left, top, width, height } = element.getBoundingClientRect()
      const visible = state === 'ready' && width > 1 && height > 1
      if (visible) {
        void browser.setBounds({ tabId, x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) })
      }
      void browser.setVisible({ tabId, visible })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [body, state, tabId])

  useEffect(() => {
    if (!tabId || state !== 'ready' || page.kind !== 'server') return
    const timer = window.setTimeout(() => {
      if (!body.current?.clientWidth) return
      window.api.workspace.viewer.browser.capture({ tabId }).then(
        (picture) => useConductorPreviewStore.getState().setPicture(page.url, picture),
        () => undefined
      )
    }, PICTURE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [body, loads, page, state, tabId])

  const reload = useCallback(() => {
    if (state !== 'ready' || !tabId) {
      setAttempt((value) => value + 1)
      return
    }
    void pageUrl(chat, page).then(
      () => window.api.workspace.viewer.browser.reload({ tabId }),
      () => setState('failed')
    )
  }, [chat, page, state, tabId])

  return { tabId, state, reload }
}
