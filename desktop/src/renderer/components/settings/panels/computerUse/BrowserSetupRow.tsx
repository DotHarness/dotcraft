import type { JSX } from 'react'

import type { BrowserFamily, BrowserSetupStatus } from '../../../../../shared/chromeSetup'
import { useT } from '../../../../contexts/LocaleContext'
import { BROWSER_LOGO_URLS } from '../../../ui/browserLogos'
import { Button } from '../../../ui/Button'
import { StatusIndicator } from '../../../ui/StatusIndicator'
import { BROWSER_NAMES, browserSetupSummary, chromeStatusTone } from './chromeSetup'
import { ComputerUseControlRow, type ControlRowToggle } from './ComputerUseControlRow'
import type { ChromeSetup } from './useChromeSetup'
import styles from './ComputerUsePanel.module.css'

export function BrowserLogo({ family }: { family: BrowserFamily }): JSX.Element {
  return <img src={BROWSER_LOGO_URLS[family]} alt="" width={38} height={38} />
}

export function BrowserSetupRow({ family, status, setup, onManage, toggle }: {
  family: BrowserFamily
  status: BrowserSetupStatus
  setup: ChromeSetup
  onManage: () => void
  toggle?: ControlRowToggle
}): JSX.Element {
  const t = useT()
  const summary = browserSetupSummary(status, t)
  const ready = status.extension.ok
  const disabled = status.extension.code === 'extensionDisabled'
  return (
    <ComputerUseControlRow
      icon={<BrowserLogo family={family} />}
      name={BROWSER_NAMES[family].full}
      detail={(
        <span className={styles.status}>
          <StatusIndicator tone={chromeStatusTone(summary.tone)} />
          {summary.label}
        </span>
      )}
      action={ready ? (
        <Button size="toolbar" variant="secondary" onClick={onManage}>{t('settings.chrome.manage')}</Button>
      ) : (
        <Button
          size="toolbar"
          variant="secondary"
          disabled={setup.busy != null}
          onClick={() => void (disabled ? setup.openBrowser(family, 'extensions') : setup.installExtension(family))}
        >
          {t(disabled ? 'settings.chrome.openExtensions' : 'settings.computerUse.browser.install')}
        </Button>
      )}
      toggle={ready ? toggle : undefined}
    />
  )
}
