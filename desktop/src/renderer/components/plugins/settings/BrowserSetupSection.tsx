import { useId, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { useUIStore } from '../../../stores/uiStore'
import { useFreshBrowserSetup } from '../../browserExtension/useFreshBrowserSetup'
import { BrowserSetupRow } from '../../settings/panels/computerUse/BrowserSetupRow'
import { installedBrowsers } from '../../settings/panels/computerUse/chromeSetup'
import { useChromeSetup } from '../../settings/panels/computerUse/useChromeSetup'
import { SettingsGroup } from '../../settings/SettingsGroup'
import { SETTINGS_SURFACE_CLASS } from '../../settings/settingsTypography'
import styles from './PluginSettings.module.css'

export function BrowserSetupSection(): JSX.Element | null {
  const t = useT()
  const headingId = useId()
  const setup = useChromeSetup()
  const browsers = installedBrowsers(useFreshBrowserSetup(true))
  if (browsers.length === 0) return null
  return (
    <section className={`${styles.section} ${SETTINGS_SURFACE_CLASS}`} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h2 id={headingId} className={styles.heading}>{t('settings.computerUse.browser.setup')}</h2>
      </div>
      <SettingsGroup>
        {browsers.map(([family, status]) => (
          <BrowserSetupRow
            key={family}
            family={family}
            status={status}
            setup={setup}
            onManage={() => useUIStore.getState().openSettings('computerControl')}
          />
        ))}
      </SettingsGroup>
    </section>
  )
}
