import { useEffect, useState, type JSX } from 'react'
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
import { SplitButton, type SplitButtonItem } from '../ui/SplitButton'
import styles from './ServerPreviewCard.module.css'

const PICTURE_DELAY_MS = 1000
const EMPTY_PICTURE = 'data:image/png;base64,'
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
  const page = tab?.kind === 'browser' && !tab.loading && !tab.errorMessage ? tab : undefined
  const onScreen = page !== undefined && onConversation && detailPanelVisible
    && activeDetailTab.kind === 'viewer' && activeDetailTab.id === page.id
  const due = !snapshot || (!snapshot.final && !turnRunning)
  const pending = due && !missed && onScreen && (!serverId || live?.status === 'running')
  const pageId = page?.id
  const pageTitle = page?.title

  useEffect(() => {
    if (!pending || !pageId) return
    let active = true
    const timer = window.setTimeout(() => {
      window.api.workspace.viewer.browser.capture({ tabId: pageId }).then((picture) => {
        if (!active) return
        if (picture.length > EMPTY_PICTURE.length) useServerPreviewStore.getState().setSnapshot(previewKey, { picture, title: pageTitle, final: !turnRunning })
        else setMissed(true)
      }, () => { if (active) setMissed(true) })
    }, PICTURE_DELAY_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [pageId, pageTitle, pending, previewKey, turnRunning])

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
      {snapshot || pending ? (
        <div className={styles.picture}>
          {snapshot ? <img src={snapshot.picture} alt="" draggable={false} /> : null}
        </div>
      ) : null}
      <div className={styles.row}>
        {snapshot || pending ? null : (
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
