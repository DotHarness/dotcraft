import type { JSX, ReactNode } from 'react'

import type { BrowserFamily, BrowserSetupCheck, BrowserSetupStatus } from '../../../../../shared/chromeSetup'
import { useT } from '../../../../contexts/LocaleContext'
import { ExtensionsIcon, OpenInBrowserIcon, RefreshIcon, WrenchIcon } from '../../../ui/AppIcons'
import { BROWSER_LOGO_URLS } from '../../../ui/browserLogos'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { StatusIndicator } from '../../../ui/StatusIndicator'
import { SettingsBreadcrumb } from '../../SettingsBreadcrumb'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { SettingsPanelShell } from '../../SettingsPanelShell'
import { settingsHintStyle, settingsLabelStyle } from '../../settingsTypography'
import { BROWSER_NAMES, browserSetupSummary, chromeStatusTone, nativeHostActionLabel } from './chromeSetup'
import type { ChromeSetup } from './useChromeSetup'
import styles from './ComputerUsePanel.module.css'

export function BrowserDetailPage({
  family,
  status,
  setup,
  onBack
}: {
  family: BrowserFamily
  status: BrowserSetupStatus
  setup: ChromeSetup
  onBack: () => void
}): JSX.Element {
  const t = useT()
  const name = BROWSER_NAMES[family]
  const summary = browserSetupSummary(status, t)
  const badgeTone = chromeStatusTone(summary.tone)
  const busy = setup.busy != null

  return (
    <SettingsPanelShell
      title={name.full}
      breadcrumb={<SettingsBreadcrumb parentLabel={t('settings.chrome.pageTitle')} currentLabel={name.full} onBack={onBack} />}
      action={
        <IconButton
          icon={<RefreshIcon size={15} />}
          label={t('settings.chrome.refreshStatus')}
          tooltipLabel={t('settings.chrome.refreshStatus')}
          tooltipPlacement="top"
          onClick={() => void setup.reload()}
          disabled={setup.loading}
          disabledReason={setup.loading ? t('settings.loading') : undefined}
        />
      }
    >
      <SettingsGroup flush>
        <div className={styles.detailStatus}>
          <div className={styles.detailIdentity}>
            <img src={BROWSER_LOGO_URLS[family]} alt="" width={38} height={38} />
            <div className={styles.controlText}>
              <strong style={settingsLabelStyle()}>{name.full}</strong>
              <span style={settingsHintStyle()}>{t('settings.computerUse.browser.subtitle', { name: name.short })}</span>
            </div>
            <span className="dc-status-badge" data-tone={badgeTone === 'neutral' ? undefined : badgeTone}>{summary.label}</span>
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title={t('settings.computerUse.browser.setup')}>
        <CheckRow
          label={t('settings.computerUse.browser.check.browser')}
          check={status.running}
          okText={t('settings.computerUse.browser.check.running', { name: name.short })}
          failText={t('settings.computerUse.browser.check.notRunning', { name: name.short })}
          action={
            <Button size="toolbar" variant="secondary" disabled={busy} onClick={() => void setup.openBrowser(family)}>
              <OpenInBrowserIcon size={14} />
              {t('settings.chrome.openBrowser', { name: name.short })}
            </Button>
          }
        />
        <CheckRow
          label={t('settings.computerUse.browser.check.extension')}
          check={status.extension}
          okText={t('settings.computerUse.browser.check.extensionReady')}
          failText={t(status.extension.code === 'extensionDisabled'
            ? 'settings.computerUse.browser.check.extensionDisabled'
            : 'settings.computerUse.browser.check.extensionMissing')}
          action={
            status.extension.code === 'extensionDisabled' ? (
              <Button size="toolbar" variant="secondary" disabled={busy} onClick={() => void setup.openBrowser(family, 'extensions')}>
                <ExtensionsIcon size={14} />
                {t('settings.chrome.openExtensions')}
              </Button>
            ) : (
              <Button size="toolbar" variant="secondary" disabled={busy} onClick={() => void setup.installExtension(family)}>
                <ExtensionsIcon size={14} />
                {t('settings.computerUse.browser.install')}
              </Button>
            )
          }
        />
        <CheckRow
          label={t('settings.computerUse.browser.check.nativeHost')}
          check={status.nativeHost}
          okText={t('settings.computerUse.browser.check.nativeHostReady')}
          failText={t('settings.computerUse.browser.check.nativeHostMissing')}
          action={
            <Button size="toolbar" variant="secondary" disabled={busy} onClick={() => void setup.installNativeHost(family)}>
              <WrenchIcon size={14} />
              {nativeHostActionLabel(status, t)}
            </Button>
          }
        />
        <CheckRow
          label={t('settings.computerUse.browser.check.connection')}
          check={status.backend}
          okText={t('settings.computerUse.browser.check.connected')}
          failText={t('settings.computerUse.browser.check.disconnected')}
        />
      </SettingsGroup>
    </SettingsPanelShell>
  )
}

function CheckRow({ label, check, okText, failText, action }: {
  label: string
  check: BrowserSetupCheck
  okText: string
  failText: string
  action?: ReactNode
}): JSX.Element {
  return (
    <SettingsRow
      label={label}
      description={
        <span className={styles.status}>
          <StatusIndicator tone={check.ok ? 'success' : 'warning'} />
          {check.ok ? okText : failText}
        </span>
      }
      control={check.ok ? undefined : action}
    />
  )
}
