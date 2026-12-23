import { useEffect, useEffectEvent, useState, type JSX } from 'react'
import { ExternalLink, Globe2, Link2, Square } from 'lucide-react'
import { isActiveDevServer } from '../../../shared/devServers'
import { useT } from '../../contexts/LocaleContext'
import { useDetailPanelPresentation } from '../../stores/detailPanelPresentation'
import { useServerPreviewStore } from '../../stores/serverPreviewStore'
import { useUIStore } from '../../stores/uiStore'
import { matchesPreviewUrl } from '../../utils/browserUseOpenHandler'
import { openDevServerTab, stopDevServer, useDevServers, useDevServerScope } from '../../utils/devServers'
import type { StartedServer } from '../../utils/startedServer'
import { copyLinkText, openWebLink, shortenUrlForDisplay } from '../../utils/webLinks'
import { Skeleton } from '../ui/Skeleton'
import { SplitButton, type SplitButtonItem } from '../ui/SplitButton'
import styles from './ServerPreviewCard.module.css'

const CAPTURE_DELAYS_MS = [200, 500, 1000, 2000]
const GLYPH = { size: 14, strokeWidth: 1.75 } as const

export function ServerPreviewCard({ previewKey, threadId, server, turnRunning }: {
  previewKey: string
  threadId: string
  server: StartedServer
  turnRunning: boolean
}): JSX.Element {
  const t = useT()
  const { url, name, serverId } = server
  const list = useDevServers(useDevServerScope(threadId))
  const [missed, setMissed] = useState(false)
  const snapshot = useServerPreviewStore((state) => state.snapshots.get(previewKey))
  const onConversation = useUIStore((state) => state.activeMainView === 'conversation')
  const { tabs, scope, detailPanelVisible, activeDetailTab } = useDetailPanelPresentation()

  const live = serverId ? list?.servers.find((entry) => entry.serverId === serverId && isActiveDevServer(entry)) : undefined
  const stopped = serverId !== undefined && list !== null && !live
  const tab = scope.threadId === threadId
    ? tabs.find((entry) => entry.kind === 'browser' && matchesPreviewUrl(entry.currentUrl, url))
    : undefined
  const page = tab?.kind === 'browser' && !tab.errorMessage ? tab : undefined
  const onScreen = page !== undefined && onConversation && detailPanelVisible
    && activeDetailTab.kind === 'viewer' && activeDetailTab.id === page.id
  const showPicture = !!snapshot || (onScreen && !stopped)
  const due = !snapshot || (!snapshot.final && !turnRunning)
  const pageId = due && onScreen && !page.loading && (!serverId || live?.status === 'running') ? page.id : undefined
  const pageTitle = page?.title
  const savePicture = useEffectEvent((picture: string) => {
    useServerPreviewStore.getState().setSnapshot(previewKey, { picture, title: pageTitle, final: !turnRunning })
  })

  useEffect(() => {
    if (!pageId) return
    setMissed(false)
    let active = true
    let attempt = 0
    const capture = async (): Promise<void> => {
      const picture = await window.api.workspace.viewer.browser.capture({ tabId: pageId }).catch(() => null)
      if (!active) return
      if (picture) savePicture(picture)
      else if (++attempt < CAPTURE_DELAYS_MS.length) timer = window.setTimeout(capture, CAPTURE_DELAYS_MS[attempt])
      else setMissed(true)
    }
    let timer = window.setTimeout(capture, CAPTURE_DELAYS_MS[attempt])
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [pageId, page?.currentUrl, previewKey, turnRunning])

  const address = shortenUrlForDisplay(url)
  const knownTitle = (stopped ? undefined : pageTitle) ?? snapshot?.title
  const title = knownTitle && knownTitle !== address ? knownTitle : name
  const open = (): void => { openDevServerTab(threadId, url, name) }
  const openLabel = t('turnArtifacts.openHtmlInBrowserAria', { file: title })

  const items: SplitButtonItem[] = [
    {
      key: 'systemBrowser',
      label: t('viewer.browser.openExternal'),
      icon: <ExternalLink {...GLYPH} />,
      onClick: () => void openWebLink({ url, destination: 'systemBrowser', threadId, t })
    },
    { key: 'copyLink', label: t('conversation.link.copyLink'), icon: <Link2 {...GLYPH} />, onClick: () => void copyLinkText(url, t) },
    ...(live ? [{
      key: 'stopServer',
      label: t('devServers.stopServer'),
      icon: <Square {...GLYPH} />,
      onClick: () => void stopDevServer(live.serverId, t)
    }] : [])
  ]

  return (
    <div className={styles.card}>
      {showPicture ? (
        <div className={styles.picture}>
          {snapshot ? <img src={snapshot.picture} alt="" draggable={false} /> : (
            <>
              {!missed && <Skeleton height="100%" radius={0} />}
              <Globe2 className={styles.placeholder} size={24} strokeWidth={1.5} aria-hidden="true" />
            </>
          )}
        </div>
      ) : null}
      <div className={styles.row}>
        {showPicture ? null : (
          <span className={styles.icon} aria-hidden="true"><Globe2 size={20} strokeWidth={1.5} /></span>
        )}
        <button
          type="button"
          className={styles.open}
          aria-label={openLabel}
          onClick={open}
        >
          <span className={styles.title}>{title}</span>
          <span className={styles.address}>{stopped ? `${address} · ${t('devServers.stopped')}` : address}</span>
        </button>
        <div className={styles.actions}>
          <SplitButton
            variant="outlineGhost"
            label={t('threadHeader.open')}
            icon={<Globe2 {...GLYPH} />}
            tooltip={openLabel}
            menuLabel={t('viewer.moreActions')}
            items={items}
            onClick={open}
          />
        </div>
      </div>
    </div>
  )
}
