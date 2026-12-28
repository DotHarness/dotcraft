import { useCallback, useEffect, useRef, useState } from 'react'
import { Globe } from 'lucide-react'
import type { BrowserPageSize } from '../../../../shared/viewer/browserFeedback'
import { useT } from '../../../contexts/LocaleContext'
import { raiseBrowserGuest } from '../../../browser/browserGuestHost'
import { useDetailPanelStore } from '../../../stores/detailPanelStore'
import { useDetailPanelPresentation } from '../../../stores/detailPanelPresentation'
import { useTransientOverlayStore } from '../../../stores/transientOverlayStore'
import { useUIStore } from '../../../stores/uiStore'
import { openPageTabs } from './browserAddressSuggestions'
import { BrowserDeviceHandles, BrowserDeviceToolbar } from './BrowserDeviceToolbar'
import { BrowserFeedbackControls, BrowserFindBar } from './BrowserFeedbackControls'
import { BrowserPageError } from './BrowserPageError'
import { BrowserPageFeedback } from './BrowserPageFeedback'
import { BrowserToolbar } from './BrowserToolbar'
import { useBrowserFeedback } from './useBrowserFeedback'
import { resolveAddressInput } from '../../../../shared/viewer/browserAddress'
import { formatBrowserAddress } from '../../../utils/viewerUrlAddress'
import { pageImageAttachment } from '../../../utils/pageImage'
import { BrowserServerLogs, BrowserServerState } from './BrowserDevServerPanels'
import { BrowserServersMenu } from './BrowserServersMenu'
import { useBrowserDevServer } from './useBrowserDevServer'

export interface BrowserTabPlace {
  readonly threadId: string
  readonly projectKey: string
  readonly workspacePath: string
  readonly folder: string
  readonly draftKey: string | null
  readonly visible: boolean
  readonly onPageShown: (body: HTMLElement | null) => void
}

interface BrowserViewerTabProps {
  tabId: string
  place?: BrowserTabPlace
}

type ViewerStoreSnapshot = ReturnType<typeof useDetailPanelStore.getState>

function findBrowserTab(
  state: ViewerStoreSnapshot,
  threadId: string | null,
  tabId: string,
  projectKey?: string
) {
  if (!threadId) return null
  const found = state.getThreadState(threadId, projectKey).tabs.find((item) => item.id === tabId)
  return found?.kind === 'browser' ? found : null
}

export function BrowserViewerTab({ tabId, place }: BrowserViewerTabProps): JSX.Element {
  const t = useT()
  const feedback = useBrowserFeedback(tabId)
  const panelThreadId = useDetailPanelStore((s) => s.currentThreadId)
  const currentThreadId = place?.threadId ?? panelThreadId
  const placeProjectKey = place?.projectKey
  const existsTab = useDetailPanelStore((s) => Boolean(findBrowserTab(s, currentThreadId, tabId, placeProjectKey)))
  const restore = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.restore ?? 'none')
  const loading = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.loading ?? false)
  const canGoBack = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.canGoBack ?? false)
  const canGoForward = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.canGoForward ?? false)
  const currentUrl = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.currentUrl ?? '')
  const crashed = useDetailPanelStore((s) => Boolean(findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.crashed))
  const blockedMessage = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.blockedMessage ?? '')
  const downloadMessage = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.downloadMessage ?? '')
  const errorMessage = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.errorMessage ?? '')
  const loadError = useDetailPanelStore((s) => findBrowserTab(s, currentThreadId, tabId, placeProjectKey)?.loadError)
  const panelWorkspacePath = useDetailPanelStore((s) => s.currentWorkspacePath)
  const workspacePath = place?.workspacePath ?? panelWorkspacePath
  const panelProjectKey = useDetailPanelStore((s) => s.getCurrentScope()?.projectKey)
  const projectKey = placeProjectKey ?? panelProjectKey
  const updateBrowserTab = useDetailPanelStore((s) => s.updateBrowserTab)
  const activeMainView = useUIStore((s) => s.activeMainView)
  const quickOpen = useUIStore((s) => s.quickOpenVisible)
  const blocked = useTransientOverlayStore((s) => s.nativeViewBlockerCount > 0)
  const { activeDetailTab, detailPanelVisible } = useDetailPanelPresentation()

  const [readyTab, setReadyTab] = useState<string | null>(null)
  const [openAttempt, setOpenAttempt] = useState(0)
  const [logsOpen, setLogsOpen] = useState(false)
  const devServer = useBrowserDevServer({ threadId: currentThreadId, tabId, currentUrl, folder: place?.folder })
  const serverCoversPage = devServer.state.kind !== 'none'
  const bodyRef = useRef<HTMLDivElement>(null)

  const draftThreadId = place ? place.draftKey : currentThreadId
  const { device } = feedback.state
  const viewport = device.agentSize ?? device.size
  const resizePage = (size: BrowserPageSize | null): void => feedback.run(() => window.api.workspace.viewer.browser.setDeviceSize({ tabId, size }))

  const pageError = crashed ? 'crashed' : loadError
  const isBlank = !currentUrl || currentUrl === 'about:blank' || currentUrl.startsWith('data:')
  const isActiveBrowserSurface = existsTab && (place ? place.visible : (
    activeMainView === 'conversation' &&
    detailPanelVisible &&
    !quickOpen &&
    !blocked &&
    activeDetailTab.kind === 'viewer' &&
    activeDetailTab.id === tabId))
  const pageVisible = isActiveBrowserSurface && !isBlank && !pageError && !serverCoversPage && readyTab === tabId

  useEffect(() => {
    if (!currentThreadId || !workspacePath || !existsTab) return
    let disposed = false
    const state = useDetailPanelStore.getState()
    const found = findBrowserTab(state, currentThreadId, tabId, placeProjectKey)
    const initialUrl = found?.currentUrl || 'about:blank'
    void window.api.workspace.viewer.browser.create({
      tabId,
      threadId: currentThreadId,
      workspacePath,
      projectKey,
      ...(found?.browserStorageId ? { browserStorageId: found.browserStorageId } : {}),
      restore,
      initialUrl
    }).then((snapshot) => {
      if (disposed) return
      setReadyTab(tabId)
      updateBrowserTab(currentThreadId, tabId, {
        browserStorageId: snapshot.browserStorageId,
        suspended: snapshot.suspended,
        currentUrl: snapshot.currentUrl,
        title: snapshot.title,
        ...(snapshot.faviconDataUrl ? { faviconDataUrl: snapshot.faviconDataUrl } : {}),
        canGoBack: snapshot.canGoBack,
        canGoForward: snapshot.canGoForward,
        loading: snapshot.loading
      })
      return window.api.workspace.viewer.browser.enableFeedback({ tabId, labels: {
        back: t('viewer.browser.back'), forward: t('viewer.browser.forward'), reload: t('viewer.browser.reload'),
        cut: t('conversation.selection.cut'), copy: t('conversation.selection.copy'), paste: t('conversation.selection.paste'),
        copyLink: t('viewer.browser.copyLink'), newTab: t('viewer.browser.newTab'),
        external: t('viewer.browser.openExternal'), inspect: t('viewer.browser.inspect'), quoteSelection: t('viewer.browser.annotate'),
        attachImage: draftThreadId ? t('viewer.browser.attachImage') : undefined
      } }).then(feedback.initialize)
    }).catch(error => {
      if (!disposed) updateBrowserTab(currentThreadId, tabId, { errorMessage: String(error instanceof Error ? error.message : error) })
    })
    return () => { disposed = true }
  }, [currentThreadId, existsTab, tabId, updateBrowserTab, workspacePath, projectKey, placeProjectKey, restore, t, feedback.initialize, openAttempt, draftThreadId])

  useEffect(() => window.api.workspace.viewer.browser.onFeedback((event) => {
    if (event.type !== 'image' || event.tabId !== tabId || !draftThreadId) return
    feedback.run(async () => {
      const image = await pageImageAttachment(event.image)
      useUIStore.getState().requestComposerImageAttachment({ ...image, threadId: draftThreadId })
    })
  }), [draftThreadId, feedback.run, tabId])

  const raised = place !== undefined
  useEffect(() => raised ? raiseBrowserGuest(tabId) : undefined, [raised, tabId])

  const onPageShown = place?.onPageShown
  useEffect(() => {
    if (!onPageShown || !pageVisible) return
    onPageShown(bodyRef.current)
    return () => onPageShown(null)
  }, [onPageShown, pageVisible])

  const pushBounds = useCallback(() => {
    if (!pageVisible) return
    if (!bodyRef.current) return
    if (!bodyRef.current.isConnected) return
    const rect = bodyRef.current.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1) return
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) return
    void window.api.workspace.viewer.browser.setBounds({
      tabId,
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    })
  }, [pageVisible, tabId])

  useEffect(() => {
    if (!existsTab) return
    const visible = pageVisible
    if (visible) {
      pushBounds()
      void window.api.workspace.viewer.browser.setActive({ tabId })
    }
    void window.api.workspace.viewer.browser.setVisible({ tabId, visible })
    return () => {
      void window.api.workspace.viewer.browser.setVisible({ tabId, visible: false })
    }
  }, [existsTab, tabId, pageVisible, pushBounds])

  const scheduleBounds = useCallback(() => {
    if (!pageVisible) return () => {}
    const requestFrame = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0)
    const cancelFrame = typeof window.cancelAnimationFrame === 'function'
      ? window.cancelAnimationFrame.bind(window)
      : (handle: number) => window.clearTimeout(handle)
    const frame = requestFrame(() => pushBounds())
    return () => cancelFrame(frame)
  }, [pageVisible, pushBounds])

  useEffect(() => {
    if (!existsTab || !pageVisible) return
    let cancelPendingBounds: (() => void) | null = null
    const queueBounds = () => {
      cancelPendingBounds?.()
      cancelPendingBounds = scheduleBounds()
    }
    queueBounds()
    const resizeObserver = new ResizeObserver(() => {
      queueBounds()
    })
    if (bodyRef.current) {
      resizeObserver.observe(bodyRef.current)
      const viewport = bodyRef.current.closest('[data-detail-panel-viewport]')
      if (viewport) resizeObserver.observe(viewport)
    }
    const onResize = () => queueBounds()
    const onScroll = () => queueBounds()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      cancelPendingBounds?.()
      resizeObserver.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [existsTab, pageVisible, scheduleBounds])

  const reload = (): void => {
    if (readyTab === tabId) void window.api.workspace.viewer.browser.reload({ tabId })
    else setOpenAttempt((attempt) => attempt + 1)
  }

  if (!existsTab) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        color: 'var(--text-secondary)',
        fontSize: '13px'
      }}>
        {t('viewer.missingFile')}
      </div>
    )
  }

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <BrowserToolbar
        url={isBlank ? '' : formatBrowserAddress(currentUrl)}
        loading={loading}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onBack={() => window.api.workspace.viewer.browser.back({ tabId })}
        onForward={() => window.api.workspace.viewer.browser.forward({ tabId })}
        onReload={reload}
        onStop={() => window.api.workspace.viewer.browser.stop({ tabId })}
        onNavigate={(url) => {
          const target = !isBlank && url.trim() === formatBrowserAddress(currentUrl) ? currentUrl : resolveAddressInput(url)
          void window.api.workspace.viewer.browser.navigate({ tabId, url: target })
        }}
        onSwitchTab={(id) => useDetailPanelStore.getState().setActiveViewerTab(id)}
        otherTabs={() => place || !currentThreadId ? []
          : openPageTabs(useDetailPanelStore.getState().getThreadState(currentThreadId).tabs).filter((tab) => tab.id !== tabId)}
        onOpenExternal={() => window.api.workspace.viewer.browser.openExternal({ tabId })}
        onAddressDismiss={() => { if (pageVisible) void window.api.workspace.viewer.browser.setActive({ tabId }) }}
        annotate={<BrowserPageFeedback tabId={tabId} threadId={draftThreadId} body={bodyRef} viewport={viewport} disabled={isBlank} run={feedback.run} />}
        controls={(
          <>
            <BrowserFeedbackControls active={isActiveBrowserSurface} pageShown={pageVisible} tabId={tabId} state={feedback.state} run={feedback.run} />
            {devServer.scope ? (
              <BrowserServersMenu
                scope={devServer.scope}
                list={devServer.list}
                boundServer={devServer.server}
                logsOpen={logsOpen}
                onToggleLogs={() => setLogsOpen((open) => !open)}
              />
            ) : null}
          </>
        )}
      />
      <BrowserDeviceToolbar device={device} onResize={resizePage} onClose={() => resizePage(null)} />
      <BrowserFindBar active={isActiveBrowserSurface} tabId={tabId} state={feedback.state.find} run={feedback.run} />
      {feedback.state.error && <div role="alert">{feedback.state.error}</div>}

      {!pageError && (blockedMessage || downloadMessage || errorMessage) && (
        <div
          role="status"
          style={{
            padding: '6px 10px',
            borderBottom: '1px solid var(--border-default)',
            color: 'var(--text-secondary)',
            fontSize: '12px',
            backgroundColor: 'var(--warning-bg)'
          }}
        >
          {blockedMessage || downloadMessage || errorMessage}
        </div>
      )}

      <div
        ref={bodyRef}
        style={{
          position: 'relative',
          flex: 1,
          overflow: 'hidden',
          background: viewport ? 'var(--bg-secondary)' : 'var(--bg-primary)'
        }}
      >
        {device.size && !device.agentSize && pageVisible && <BrowserDeviceHandles body={bodyRef} size={device.size} onResize={resizePage} />}
        {pageError && !serverCoversPage && <BrowserPageError error={pageError} onReload={reload} />}
        {isBlank && !pageError && (
          <div style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            padding: '24px',
            textAlign: 'center',
            pointerEvents: 'none'
          }}>
            <Globe size={48} strokeWidth={1.25} aria-hidden style={{ display: 'block', color: 'var(--text-dimmed)' }} />
            <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)' }}>
              {t('viewer.browser.startTitle')}
            </span>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {t('viewer.browser.startPageHint')}
            </span>
          </div>
        )}
        {!isBlank && (
          <BrowserServerState
            state={devServer.state}
            scope={devServer.scope}
            configurationName={devServer.configurationName}
            logsOpen={logsOpen && devServer.server !== null}
            onShowLogs={() => setLogsOpen(true)}
          />
        )}
      </div>
      {logsOpen && devServer.server ? <BrowserServerLogs serverId={devServer.server.serverId} /> : null}
    </div>
  )
}
