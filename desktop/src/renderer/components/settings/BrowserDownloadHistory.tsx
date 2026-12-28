import { useEffect, useState } from 'react'
import { FileText, Trash2, X } from 'lucide-react'
import type { BrowserDownloadRecord } from '../../../shared/viewer/browserFeedback'
import { useT } from '../../contexts/LocaleContext'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { BrowserHistoryPage } from './BrowserHistoryPage'
import css from './BrowserHistory.module.css'

export function BrowserDownloadHistory(): JSX.Element {
  const t = useT()
  const [api] = useState(() => window.api.workspace.viewer.browser)
  const [records, setRecords] = useState<BrowserDownloadRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    let updated = false
    const unsubscribe = api.onFeedback(event => {
      if (event.type === 'downloads') { updated = true; setRecords(event.records) }
    })
    void api.downloads().then(value => { if (!disposed && !updated) setRecords(value) })
      .catch(error => { if (!disposed) setError(String(error)) })
      .finally(() => { if (!disposed) setLoading(false) })
    return () => { disposed = true; unsubscribe() }
  }, [api])
  async function run(operation: () => Promise<unknown>): Promise<void> {
    setError('')
    try { await operation(); setRecords(await api.downloads()) } catch (error) { setError(String(error)) }
  }
  return (
    <BrowserHistoryPage
      title={t('browser.downloads.history')}
      searchLabel={t('browser.downloads.search')}
      emptyLabel={t('browser.downloads.emptyHint')}
      noResultsLabel={t('browser.downloads.noResults')}
      loading={loading}
      error={error}
      items={records}
      clearable={records.some(record => record.state !== 'progressing')}
      onClear={() => void run(() => api.removeDownload({}))}
      textOf={record => `${record.filename} ${record.url}`}
      timeOf={record => record.startedAt}
      renderItem={(record, time) => (
        <div key={record.id} className={`dc-settings-row ${css.row}`}>
          <FileText className={css.icon} aria-hidden />
          <div className={css.file}>
            <span className={css.name} title={record.filename}>{record.filename}</span>
            <span className={css.meta}>
              <span className={css.detail} title={record.url}>{new URL(record.url).host || record.url}</span>
              <span>{formatBytes(record.receivedBytes)}{record.state !== 'completed' && record.totalBytes > 0 && ` / ${formatBytes(record.totalBytes)}`}</span>
              {record.state !== 'completed' && <span>{t(`viewer.browser.download.${record.state}`)}</span>}
            </span>
            {record.state === 'progressing' && <progress aria-label={record.filename}
              max={record.totalBytes || undefined} value={record.totalBytes ? record.receivedBytes : undefined} />}
          </div>
          {record.state === 'completed' && <Button size="sm" onClick={() => void run(() => api.openDownload({ id: record.id }))}>{t('viewer.browser.openDownload')}</Button>}
          {time}
          {record.state === 'progressing'
            ? <IconButton icon={<X size={14} />} label={t('common.cancel')} tooltipLabel={t('common.cancel')}
                onClick={() => void run(() => api.cancelDownload({ id: record.id }))} />
            : <IconButton icon={<Trash2 size={14} />} label={t('browser.downloads.remove')} tooltipLabel={t('browser.downloads.remove')}
                onClick={() => void run(() => api.removeDownload({ id: record.id }))} />}
        </div>
      )}
    />
  )
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 ** 2).toFixed(1)} MB`
}
