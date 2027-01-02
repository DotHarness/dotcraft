import { useCallback, useEffect, useState, type JSX } from 'react'
import { Trash2 } from 'lucide-react'

import { useT } from '../../../../contexts/LocaleContext'
import { addToast } from '../../../../stores/toastStore'
import { useConfirmDialog } from '../../../ui/ConfirmDialog'
import { DesktopAppMark } from '../../../ui/DesktopAppMark'
import { IconButton } from '../../../ui/IconButton'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from '../../SettingsGroup'
import styles from './ComputerUsePanel.module.css'

interface AllowedApp {
  id: string
  displayName: string
}

async function readAllowedApps(): Promise<AllowedApp[]> {
  const settings = await window.api.settings.get()
  return settings.computerUse?.alwaysAllowedApps ?? []
}

export function AlwaysAllowedAppsGroup(): JSX.Element {
  const t = useT()
  const confirm = useConfirmDialog()
  const [apps, setApps] = useState<AllowedApp[]>([])

  const reload = useCallback(async (): Promise<void> => {
    const next = await readAllowedApps().catch(() => null)
    if (next) setApps(next)
  }, [])

  useEffect(() => {
    void reload()
    const onFocus = (): void => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reload])

  async function remove(app: AllowedApp): Promise<void> {
    const accepted = await confirm({
      title: t('settings.computerUse.allowedApps.removeConfirmTitle', { app: app.displayName }),
      message: t('settings.computerUse.allowedApps.removeConfirmBody'),
      confirmLabel: t('settings.computerUse.allowedApps.remove'),
      cancelLabel: t('common.cancel'),
      danger: true
    })
    if (!accepted) return
    try {
      // Re-read so an entry the main process added while the dialog was open survives.
      const next = (await readAllowedApps()).filter((entry) => entry.id !== app.id)
      await window.api.settings.set({ computerUse: { alwaysAllowedApps: next } })
      setApps(next)
    } catch (err) {
      addToast(t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  return (
    <SettingsGroup title={t('settings.computerUse.allowedApps.title')}>
      {apps.length === 0 ? (
        <SettingsEmptyRow>{t('settings.computerUse.allowedApps.empty')}</SettingsEmptyRow>
      ) : apps.map((app) => (
        <SettingsRow key={app.id}>
          <div className={styles.appRow}>
            <DesktopAppMark appId={app.id} size={24} />
            <span className={styles.appName}>{app.displayName}</span>
            <IconButton
              icon={<Trash2 size={15} aria-hidden />}
              label={t('settings.computerUse.allowedApps.removeAria', { app: app.displayName })}
              tooltipLabel={t('settings.computerUse.allowedApps.remove')}
              tooltipPlacement="top"
              onClick={() => void remove(app)}
            />
          </div>
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}
