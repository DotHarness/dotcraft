import { useEffect, useState } from 'react'
import { Globe, Trash2 } from 'lucide-react'
import type { BrowserVisitLog } from '../../../shared/viewer/browserFeedback'
import { useT } from '../../contexts/LocaleContext'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useUIStore } from '../../stores/uiStore'
import { activeDetailScopeId } from '../../utils/detailPanelScope'
import { openBrowserTab } from '../../utils/detailTabActions'
import { openWebLink } from '../../utils/webLinks'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { IconButton } from '../ui/IconButton'
import { BrowserHistoryPage } from './BrowserHistoryPage'
import css from './BrowserHistory.module.css'

export function BrowserVisitHistory(): JSX.Element {
  const t = useT()
  const confirm = useConfirmDialog()
  const [api] = useState(() => window.api.workspace.viewer.browser)
  const [log, setLog] = useState<BrowserVisitLog>({ visits: [], icons: {} })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    void api.history().then(value => { if (!disposed) setLog(value) })
      .catch(error => { if (!disposed) setError(String(error)) })
      .finally(() => { if (!disposed) setLoading(false) })
    return () => { disposed = true }
  }, [api])

  async function remove(target?: { id: string }): Promise<void> {
    setError('')
    try { await api.removeHistory(target); setLog(await api.history()) } catch (error) { setError(String(error)) }
  }

  async function clearAll(): Promise<void> {
    const confirmed = await confirm({
      title: t('browser.history.clearTitle'),
      message: t('browser.history.clearMessage'),
      confirmLabel: t('browser.downloads.clearAll'),
      danger: true
    })
    if (confirmed) await remove()
  }

  function open(url: string): void {
    if (!activeDetailScopeId()) {
      void openWebLink({ url, destination: 'systemBrowser', threadId: null, t })
      return
    }
    useUIStore.getState().setActiveMainView('conversation')
    openBrowserTab({ url, label: t('viewer.newBrowserTab') })
    useDetailPanelStore.getState().setDetailPanelVisible(true)
  }

  return (
    <BrowserHistoryPage
      title={t('browser.history.title')}
      searchLabel={t('browser.history.search')}
      emptyLabel={t('browser.history.empty')}
      noResultsLabel={t('browser.history.noResults')}
      loading={loading}
      error={error}
      items={log.visits}
      clearable={log.visits.length > 0}
      onClear={() => void clearAll()}
      textOf={visit => `${visit.title} ${visit.url}`}
      timeOf={visit => visit.visitedAt}
      renderItem={(visit, time) => {
        const { host, origin } = new URL(visit.url)
        const icon = log.icons[origin]
        return (
          <div key={visit.id} className={`dc-settings-row ${css.row}`}>
            {icon ? <img className={css.icon} src={icon} alt="" /> : <Globe className={css.icon} aria-hidden />}
            <button type="button" className={css.page} title={visit.url} onClick={() => open(visit.url)}>
              <span className={css.name}>{visit.title || visit.url}</span>
              {visit.title && <span className={css.detail}>{host}</span>}
            </button>
            {visit.agent && <span className={css.agent}>{t('browser.history.agent')}</span>}
            {time}
            <IconButton icon={<Trash2 size={14} />} label={t('browser.downloads.remove')} tooltipLabel={t('browser.downloads.remove')}
              onClick={() => void remove({ id: visit.id })} />
          </div>
        )
      }}
    />
  )
}
