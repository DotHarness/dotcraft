import { useEffect, useState } from 'react'
import { Globe, Search, Trash2 } from 'lucide-react'
import type { BrowserVisit } from '../../../shared/viewer/browserFeedback'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useUIStore } from '../../stores/uiStore'
import { activeDetailScopeId } from '../../utils/detailPanelScope'
import { openBrowserTab } from '../../utils/detailTabActions'
import { openWebLink } from '../../utils/webLinks'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { Input } from '../ui/Input'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { SettingsPanelShell } from './SettingsPanelShell'
import { SettingsBreadcrumb } from './SettingsBreadcrumb'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from './SettingsGroup'
import css from './BrowserHistory.module.css'

const PAGE_SIZE = 100

export function BrowserVisitHistory(): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const confirm = useConfirmDialog()
  const [api] = useState(() => window.api.workspace.viewer.browser)
  const [visits, setVisits] = useState<BrowserVisit[]>([])
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    void api.history().then(value => { if (!disposed) setVisits(value) })
      .catch(error => { if (!disposed) setError(String(error)) })
      .finally(() => { if (!disposed) setLoading(false) })
    return () => { disposed = true }
  }, [api])

  async function remove(target?: { id: string }): Promise<void> {
    setError('')
    try { await api.removeHistory(target); setVisits(await api.history()) } catch (error) { setError(String(error)) }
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

  const search = query.trim().toLocaleLowerCase()
  const filtered = visits.filter(visit => `${visit.title} ${visit.url}`.toLocaleLowerCase().includes(search))
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <SettingsPanelShell title={t('browser.history.title')}
    breadcrumb={<SettingsBreadcrumb parentLabel={t('settings.browserUse.pageTitle')} currentLabel={t('browser.history.title')}
      onBack={() => useUIStore.setState({ browserSettingsPage: null })} />}>
    <h1 className={css.title}>{t('browser.history.title')}</h1>
    <div className={css.search}><Search size={16} /><Input bare value={query} aria-label={t('browser.history.search')}
      placeholder={t('browser.history.search')} onChange={event => { setQuery(event.target.value); setLimit(PAGE_SIZE) }} /></div>
    {error && <p role="alert">{error}</p>}
    <SettingsGroup title={t('browser.downloads.allTime')} flush={!loading && filtered.length > 0}
      headerAction={<Button size="sm" disabled={visits.length === 0} onClick={() => void clearAll()}>{t('browser.downloads.clearAll')}</Button>}>
      {loading ? <SettingsEmptyRow>{t('common.loading')}</SettingsEmptyRow> : filtered.length === 0 ?
        search ? <SettingsEmptyRow>{t('browser.history.noResults')}</SettingsEmptyRow> :
          <SettingsRow label={t('browser.history.empty')} /> : filtered.slice(0, limit).map(visit =>
          <div key={visit.id} className={css.record}>
            <Globe size={18} aria-hidden />
            <button type="button" className={`${css.file} ${css.open}`} title={visit.url} onClick={() => open(visit.url)}>
              <strong>{visit.title || visit.url}</strong>
              <span>{visit.url}</span>
            </button>
            {visit.agent && <span className={css.agent}>{t('browser.history.agent')}</span>}
            <time className={css.time} dateTime={new Date(visit.visitedAt).toISOString()}>{time.format(visit.visitedAt)}</time>
            <IconButton icon={<Trash2 size={14} />} label={t('browser.downloads.remove')} tooltipLabel={t('browser.downloads.remove')}
              onClick={() => void remove({ id: visit.id })} />
          </div>)}
      {filtered.length > limit && <div className={css.more}>
        <Button variant="ghost" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>{t('browser.history.showMore')}</Button>
      </div>}
    </SettingsGroup>
  </SettingsPanelShell>
}
