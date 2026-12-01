import type { JSX } from 'react'

import type { BrowserFamily, BrowserSetupStatus } from '../../../../../shared/chromeSetup'
import { useT } from '../../../../contexts/LocaleContext'
import type { PluginEntry } from '../../../../stores/pluginStore'
import { pluginSubtitle } from '../../../plugins/PluginCatalogItem'
import { ExtensionsIcon, OpenInBrowserIcon, RefreshIcon, WrenchIcon } from '../../../ui/AppIcons'
import { IconButton } from '../../../ui/IconButton'
import { SettingsBreadcrumb } from '../../SettingsBreadcrumb'
import { SettingsEmptyRow, SettingsGroup } from '../../SettingsGroup'
import { SettingsPanelShell } from '../../SettingsPanelShell'
import {
  BROWSER_NAMES,
  browserSetupSummary,
  chromeStatusTone,
  installedBrowsers,
  nativeHostActionLabel
} from './chromeSetup'
import type { ChromeSetup } from './useChromeSetup'
import styles from './ComputerUsePanel.module.css'

export function ChromeDetailPage({
  plugin,
  setup,
  onBack
}: {
  plugin: PluginEntry | null
  setup: ChromeSetup
  onBack: () => void
}): JSX.Element {
  const t = useT()
  const browsers = installedBrowsers(setup.result)

  return (
    <SettingsPanelShell
      title={t('settings.chrome.detailTitle')}
      description={(plugin && pluginSubtitle(plugin)) || t('settings.chrome.pageDescription')}
      breadcrumb={
        <SettingsBreadcrumb
          parentLabel={t('settings.chrome.pageTitle')}
          currentLabel={t('settings.chrome.detailTitle')}
          onBack={onBack}
        />
      }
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
      {setup.result == null ? (
        <SettingsGroup>
          <SettingsEmptyRow>{t('settings.loading')}</SettingsEmptyRow>
        </SettingsGroup>
      ) : browsers.length === 0 ? (
        <SettingsGroup>
          <SettingsEmptyRow>{t('settings.chrome.status.noBrowser')}</SettingsEmptyRow>
        </SettingsGroup>
      ) : browsers.map(([browser, status]) => (
        <BrowserStatusGroup key={browser} browser={browser} status={status} setup={setup} />
      ))}
    </SettingsPanelShell>
  )
}

function BrowserStatusGroup({
  browser,
  status,
  setup
}: {
  browser: BrowserFamily
  status: BrowserSetupStatus
  setup: ChromeSetup
}): JSX.Element {
  const t = useT()
  const summary = browserSetupSummary(status, t)
  const badgeTone = chromeStatusTone(summary.tone)
  const openLabel = t('settings.chrome.openBrowser', { name: BROWSER_NAMES[browser].short })
  const nativeHostLabel = nativeHostActionLabel(status, t)
  const opening = setup.busy?.browser === browser && setup.busy.action === 'open'
  const installing = setup.busy?.browser === browser && setup.busy.action === 'nativeHost'

  return (
    <SettingsGroup title={BROWSER_NAMES[browser].full} flush>
      <div className={styles.detailStatus}>
        <div className={styles.detailIdentity}>
          <span className="dc-status-badge" data-tone={badgeTone === 'neutral' ? undefined : badgeTone}>
            {summary.label}
          </span>
        </div>
        <div className={styles.detailActions}>
          <IconButton
            icon={<OpenInBrowserIcon size={15} />}
            label={openLabel}
            tooltipLabel={openLabel}
            tooltipPlacement="top"
            onClick={() => void setup.openBrowser(browser)}
            disabled={setup.busy != null}
            disabledReason={opening ? t('settings.chrome.opening') : undefined}
          />
          {!status.extension.ok && (
            <IconButton
              icon={<ExtensionsIcon size={15} />}
              label={t('settings.chrome.openExtensions')}
              tooltipLabel={t('settings.chrome.openExtensions')}
              tooltipPlacement="top"
              onClick={() => void setup.openBrowser(browser, 'extensions')}
              disabled={setup.busy != null}
              disabledReason={opening ? t('settings.chrome.opening') : undefined}
            />
          )}
          <IconButton
            icon={<WrenchIcon size={15} />}
            label={nativeHostLabel}
            tooltipLabel={nativeHostLabel}
            tooltipPlacement="top"
            onClick={() => void setup.installNativeHost(browser)}
            disabled={setup.busy != null}
            disabledReason={installing ? t('settings.chrome.installingNativeHost') : undefined}
          />
        </div>
      </div>
    </SettingsGroup>
  )
}
