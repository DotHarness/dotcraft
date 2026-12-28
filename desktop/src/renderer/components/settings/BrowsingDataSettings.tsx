import { Eraser } from 'lucide-react'
import { useEffect, useId, useState, type JSX } from 'react'
import type { BrowsingDataType } from '../../../shared/viewer/types'
import { useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { useUIStore } from '../../stores/uiStore'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { ModalDialog, ModalFooter } from '../ui/ModalDialog'
import { ModalHeader } from '../ui/ModalHeader'
import css from './BrowsingDataSettings.module.css'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

const DATA_TYPES = [
  ['siteData', 'settings.browserUse.data.siteData'],
  ['cache', 'settings.browserUse.data.cache'],
  ['history', 'browser.history.title'],
  ['downloads', 'browser.downloads.history']
] as const satisfies ReadonlyArray<readonly [BrowsingDataType, string]>

export function BrowsingDataSettings(): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <SettingsGroup title={t('settings.browserUse.browsingData')}>
      <SettingsRow
        label={t('browser.history.title')}
        description={t('browser.history.hint')}
        control={<Button onClick={() => useUIStore.setState({ browserSettingsPage: 'history' })}>{t('browser.downloads.manage')}</Button>}
      />
      <SettingsRow
        label={t('settings.browserUse.clearData')}
        description={t('settings.browserUse.clearDataHint')}
        control={<Button onClick={() => setOpen(true)}>{t('settings.browserUse.clearDataAction')}</Button>}
      />
      {open && <ClearBrowsingDataDialog onClose={() => setOpen(false)} />}
    </SettingsGroup>
  )
}

function ClearBrowsingDataDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT()
  const titleId = useId()
  const [selected, setSelected] = useState<BrowsingDataType[]>(DATA_TYPES.map(([type]) => type))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  async function clear(): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await window.api.workspace.viewer.browserUse.clearData(selected)
      addToast(t('settings.browserUse.dataCleared'), 'success')
      onClose()
    } catch (cause) {
      setError(t('settings.browserUse.dataClearFailed', { error: cause instanceof Error ? cause.message : String(cause) }))
      setBusy(false)
    }
  }

  return (
    <ModalDialog
      titleId={titleId}
      width={420}
      onDismiss={busy ? undefined : onClose}
      onSubmit={() => void clear()}
      header={<ModalHeader icon={<Eraser size={18} strokeWidth={2} aria-hidden />} title={t('settings.browserUse.clearData')} titleId={titleId} onClose={onClose} closeLabel={t('common.cancel')} />}
      error={error || null}
      footer={(
        <ModalFooter>
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="danger" disabled={busy || selected.length === 0}>{t('settings.browserUse.clearDataAction')}</Button>
        </ModalFooter>
      )}
    >
      <div className={css.types}>
        {DATA_TYPES.map(([type, label]) => (
          <Checkbox
            key={type}
            label={t(label)}
            checked={selected.includes(type)}
            disabled={busy}
            onChange={(checked) => setSelected((current) => checked ? [...current, type] : current.filter((item) => item !== type))}
          />
        ))}
      </div>
    </ModalDialog>
  )
}
