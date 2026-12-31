import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { devServerPortOfUrl, matchesPreviewUrl } from '../../../shared/devServers'
import type { BrowserViewerTab as BrowserTab } from '../../../shared/viewer/types'
import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useT } from '../../contexts/LocaleContext'
import { hydrateDetailPanel } from '../../hooks/useDetailPanelLifecycle'
import { useConductorPreviewStore, type PreviewServer } from '../../stores/conductorPreviewStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import type { WatchedChat } from '../../stores/sideChatStore'
import { BrowserTabAudio } from '../detail/viewers/BrowserTabAudio'
import { BrowserTabIcon } from '../detail/viewers/BrowserTabIcon'
import { BrowserViewerTab, type BrowserTabPlace } from '../detail/viewers/BrowserViewerTab'
import { DetailPanelTab } from '../layout/DetailPanelTab'
import { IconButton } from '../ui/IconButton'
import { Spinner } from '../ui/Spinner'
import styles from './ConductorPreviewDialog.module.css'

const PICTURE_DELAY_MS = 1000

function isBrowserTab(tab: { kind: string }): tab is BrowserTab {
  return tab.kind === 'browser'
}

function useHasArea(element: HTMLElement | null): boolean {
  const [hasArea, setHasArea] = useState(false)
  useLayoutEffect(() => {
    if (!element) return
    const measure = (): void => setHasArea(element.clientWidth > 1 && element.clientHeight > 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return hasArea
}

export function PreviewBrowserContent({ chat, page, folder, draftKey, heading, onPageShown, onEmpty }: {
  chat: WatchedChat
  page: PreviewServer
  folder: string
  draftKey: string | null
  heading: HTMLElement | null
  onPageShown: (body: HTMLElement | null) => void
  onEmpty: () => void
}): JSX.Element {
  const t = useT()
  const { threadId, workspacePath } = chat
  const projectKey = normalizeWorkspaceProjectKey(chat.projectId)
  const tabs = useDetailPanelStore(useShallow((state) => state.getPanel(threadId, projectKey).tabs.filter(isBrowserTab)))
  const [shownId, setShownId] = useState<string | null>(null)
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const visible = useHasArea(container)

  useEffect(() => {
    let active = true
    setShownId(null)
    void (async () => {
      const store = useDetailPanelStore.getState()
      if (!store.byThread.has(store.scopeKey(threadId, projectKey))) {
        store.patchPanel({ workspacePath, browserWorkspacePath: workspacePath }, threadId, projectKey)
      }
      await hydrateDetailPanel({ threadId, projectKey })
      if (!active) return
      const current = useDetailPanelStore.getState()
      const onServer = current.getPanel(threadId, projectKey).tabs.filter(isBrowserTab).filter((tab) => matchesPreviewUrl(tab.currentUrl, page.url))
      const existing = onServer.find((tab) => tab.automationActive === true) ?? onServer.at(-1)
      setShownId(existing?.id ?? current.openBrowser({ threadId, projectKey, initialUrl: page.url, initialLabel: page.name, activate: false }))
    })()
    return () => { active = false }
  }, [page, projectKey, threadId, workspacePath])

  const follow = useRef(false)
  const known = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!shownId) return
    return window.api.workspace.viewer.browser.onEvent((event) => {
      if (event.tabId === shownId && event.type === 'request-new-tab') follow.current = true
    })
  }, [shownId])
  useEffect(() => {
    const added = tabs.find((tab) => !known.current.has(tab.id))
    known.current = new Set(tabs.map((tab) => tab.id))
    if (follow.current && added) {
      follow.current = false
      setShownId(added.id)
    } else if (shownId && !tabs.some((tab) => tab.id === shownId)) {
      if (tabs.length === 0) onEmpty()
      else setShownId(tabs.at(-1)!.id)
    }
  }, [onEmpty, shownId, tabs])

  const shown = tabs.find((tab) => tab.id === shownId)
  const onServer = shown !== undefined && !shown.loading && devServerPortOfUrl(shown.currentUrl) === devServerPortOfUrl(page.url)
  useEffect(() => {
    if (!shownId || !onServer || !visible) return
    const timer = window.setTimeout(() => {
      window.api.workspace.viewer.browser.capture({ tabId: shownId }).then(
        (picture) => useConductorPreviewStore.getState().setPicture(page.url, picture),
        () => undefined
      )
    }, PICTURE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [onServer, page.url, shown?.currentUrl, shownId, visible])

  const place = useMemo<BrowserTabPlace>(() => ({
    threadId, projectKey, workspacePath, folder, draftKey, visible, onPageShown
  }), [draftKey, folder, onPageShown, projectKey, threadId, visible, workspacePath])

  const closeTab = (tabId: string): void => {
    void window.api.workspace.viewer.browser.destroy({ tabId })
    useDetailPanelStore.getState().closeTab(threadId, tabId)
  }
  const openTab = (): void => {
    setShownId(useDetailPanelStore.getState().openBrowser({ threadId, projectKey, initialLabel: t('viewer.newBrowserTab'), activate: false }))
  }

  return (
    <>
      {heading ? createPortal(
        <span className={`dotcraft-detail-panel-header__strip ${styles.tabs}`}>
          <span className="dotcraft-detail-panel-tabs" role="tablist" aria-label={t('conductor.preview.tabs')}>
            {tabs.map((tab) => (
              <DetailPanelTab
                key={tab.id}
                tabKey={`viewer:${tab.id}`}
                className={tab.automationActive === true ? 'dotcraft-automation-viewer-tab' : undefined}
                active={tab.id === shownId}
                title={tab.currentUrl}
                icon={<BrowserTabIcon tab={tab} />}
                label={tab.label}
                status={<BrowserTabAudio tab={tab} />}
                closeLabel={`${t('viewer.close')} ${tab.label}`}
                onActivate={() => setShownId(tab.id)}
                onClose={() => closeTab(tab.id)}
              />
            ))}
          </span>
          <IconButton
            size={28}
            label={t('detailPanel.newTab')}
            tooltipPlacement="bottom"
            onClick={openTab}
            icon={<Plus size={16} aria-hidden style={{ display: 'block' }} />}
          />
        </span>,
        heading
      ) : null}
      <div ref={setContainer} className={`${styles.page} ${styles.browser}`}>
        {shown ? <BrowserViewerTab key={shown.id} tabId={shown.id} place={place} /> : (
          <div className={styles.notice}><Spinner size={18} /></div>
        )}
      </div>
    </>
  )
}
