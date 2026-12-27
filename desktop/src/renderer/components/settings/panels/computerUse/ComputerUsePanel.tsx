import { useEffect, useState, type JSX } from 'react'

import type { BrowserFamily, BrowserSetupStatus } from '../../../../../shared/chromeSetup'
import { useT } from '../../../../contexts/LocaleContext'
import { useBrowserControlStore } from '../../../../stores/browserControlStore'
import { useConnectionStore } from '../../../../stores/connectionStore'
import { findPluginEntry, operationFailureMessage, usePluginStore, type PluginEntry } from '../../../../stores/pluginStore'
import { useSkillsStore } from '../../../../stores/skillsStore'
import { addToast } from '../../../../stores/toastStore'
import { useUIStore } from '../../../../stores/uiStore'
import { PluginIcon, pluginTitle } from '../../../plugins/PluginCatalogItem'
import { PluginInstallDialog } from '../../../plugins/PluginInstallDialog'
import { showPluginInstalledToast } from '../../../plugins/pluginToasts'
import { BROWSER_LOGO_URLS } from '../../../ui/browserLogos'
import { Button } from '../../../ui/Button'
import { StatusIndicator } from '../../../ui/StatusIndicator'
import { SettingsEmptyRow, SettingsGroup } from '../../SettingsGroup'
import { SettingsPanelShell } from '../../SettingsPanelShell'
import { AlwaysAllowedAppsGroup } from './AlwaysAllowedAppsGroup'
import { BrowserDetailPage } from './BrowserDetailPage'
import { BROWSER_NAMES, browserSetupSummary, chromeStatusTone, installedBrowsers } from './chromeSetup'
import { ComputerUseControlRow } from './ComputerUseControlRow'
import { useChromeSetup } from './useChromeSetup'
import styles from './ComputerUsePanel.module.css'

const COMPUTER_PLUGIN_ID = 'computer'
const BROWSER_PLUGIN_ID = 'browser'

export function ComputerUsePanel(): JSX.Element {
  const t = useT()
  const isWindows = window.api.platform === 'win32'
  const pluginManagementEnabled = useConnectionStore((s) => s.capabilities?.pluginManagement === true)
  const plugins = usePluginStore((s) => s.plugins)
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins)
  const installPlugin = usePluginStore((s) => s.installPlugin)
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled)
  const fetchSkills = useSkillsStore((s) => s.fetchSkills)
  const mentionsOff = useBrowserControlStore((s) => s.mentionsOff)
  const setMentionEnabled = useBrowserControlStore((s) => s.setMentionEnabled)
  const setup = useChromeSetup()
  const reloadSetup = setup.reload
  const [detail, setDetail] = useState<BrowserFamily | null>(null)
  const [installDialogOpen, setInstallDialogOpen] = useState(false)
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null)

  const computerPlugin = isWindows ? findPluginEntry(plugins, COMPUTER_PLUGIN_ID) ?? null : null
  const browserPlugin = findPluginEntry(plugins, BROWSER_PLUGIN_ID) ?? null
  const browserPluginReady = browserPlugin?.installed === true && browserPlugin.enabled

  useEffect(() => {
    if (pluginManagementEnabled) void fetchPlugins()
  }, [fetchPlugins, pluginManagementEnabled])

  useEffect(() => {
    void reloadSetup()
  }, [detail, reloadSetup])

  useEffect(() => {
    const onFocus = (): void => { void reloadSetup() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reloadSetup])

  async function turnPluginOn(plugin: PluginEntry): Promise<boolean> {
    if (!plugin.installed) {
      const result = await installPlugin(plugin.id)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.installFailed'), 'error')
        return false
      }
      await fetchPlugins()
      showPluginInstalledToast(plugin, { message: t('plugins.installSuccess', { name: pluginTitle(plugin) }) })
    }
    const current = findPluginEntry(usePluginStore.getState().plugins, plugin.id) ?? plugin
    if (!current.installed) {
      addToast(t('plugins.installFailed'), 'error')
      return false
    }
    if (!current.enabled) {
      const result = await togglePluginEnabled(plugin.id, true)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.updateFailed'), 'error')
        return false
      }
    }
    await fetchSkills()
    return true
  }

  async function runPluginAction(plugin: PluginEntry, action: () => Promise<unknown>): Promise<void> {
    if (busyPluginId) return
    setBusyPluginId(plugin.id)
    try {
      await action()
    } catch {
      addToast(t(plugin.installed ? 'plugins.updateFailed' : 'plugins.installFailed'), 'error')
    } finally {
      setBusyPluginId(null)
    }
  }

  async function toggleComputerPlugin(plugin: PluginEntry, enabled: boolean): Promise<void> {
    await runPluginAction(plugin, async () => {
      if (enabled) {
        await turnPluginOn(plugin)
        return
      }
      const result = await togglePluginEnabled(plugin.id, false)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.updateFailed'), 'error')
        return
      }
      await fetchSkills()
    })
  }

  function setUpChromePlugin(): void {
    if (!browserPlugin) return
    if (!browserPlugin.installed) {
      setInstallDialogOpen(true)
      return
    }
    void runPluginAction(browserPlugin, () => turnPluginOn(browserPlugin))
  }

  function openPlugin(plugin: PluginEntry): void {
    void usePluginStore.getState().selectPlugin(plugin.id)
    const ui = useUIStore.getState()
    ui.setPluginCatalogSurface('plugins')
    ui.setActiveMainView('skills')
  }

  function browserRow(family: BrowserFamily, status: BrowserSetupStatus): JSX.Element {
    const name = BROWSER_NAMES[family]
    const logo = <img src={BROWSER_LOGO_URLS[family]} alt="" width={38} height={38} />
    if (!browserPluginReady) {
      return (
        <ComputerUseControlRow
          key={family}
          icon={logo}
          name={name.full}
          detail={t('settings.computerUse.browser.pluginMissing')}
          action={
            <Button size="toolbar" variant="secondary" disabled={busyPluginId != null} onClick={setUpChromePlugin}>
              {t(browserPlugin?.installed ? 'settings.computerUse.browser.turnOn' : 'settings.computerUse.browser.install')}
            </Button>
          }
        />
      )
    }
    const summary = browserSetupSummary(status, t)
    const statusLine = (
      <span className={styles.status}>
        <StatusIndicator tone={chromeStatusTone(summary.tone)} />
        {summary.label}
      </span>
    )
    if (!status.extension.ok) {
      const disabled = status.extension.code === 'extensionDisabled'
      return (
        <ComputerUseControlRow
          key={family}
          icon={logo}
          name={name.full}
          detail={statusLine}
          action={
            <Button
              size="toolbar"
              variant="secondary"
              disabled={setup.busy != null}
              onClick={() => void (disabled ? setup.openBrowser(family, 'extensions') : setup.installExtension(family))}
            >
              {t(disabled ? 'settings.chrome.openExtensions' : 'settings.computerUse.browser.install')}
            </Button>
          }
        />
      )
    }
    const shown = mentionsOff[family] !== false
    return (
      <ComputerUseControlRow
        key={family}
        icon={logo}
        name={name.full}
        detail={statusLine}
        action={<Button size="toolbar" variant="secondary" onClick={() => setDetail(family)}>{t('settings.chrome.manage')}</Button>}
        toggle={{
          checked: shown,
          label: t('settings.computerUse.browser.toggleAria', { name: name.short }),
          tooltip: t(shown ? 'settings.computerUse.browser.hideMention' : 'settings.computerUse.browser.showMention', { name: name.short }),
          onToggle: (next) => {
            void setMentionEnabled(family, next).catch(() => addToast(t('plugins.updateFailed'), 'error'))
          }
        }}
      />
    )
  }

  const detailStatus = detail ? setup.result?.[detail] : undefined
  if (detail && detailStatus) {
    return <BrowserDetailPage family={detail} status={detailStatus} setup={setup} onBack={() => setDetail(null)} />
  }

  const browsers = installedBrowsers(setup.result)
  return (
    <SettingsPanelShell title={t('settings.chrome.pageTitle')} description={t('settings.chrome.pageDescription')}>
      <SettingsGroup title={t('settings.chrome.control')}>
        {!pluginManagementEnabled ? (
          <SettingsEmptyRow>{t('plugins.unavailable')}</SettingsEmptyRow>
        ) : (
          <>
            {computerPlugin && (
              <ComputerUseControlRow
                icon={<PluginIcon plugin={computerPlugin} role="list" size={38} />}
                name={t('settings.computerUse.anyApp.title')}
                detail={t('settings.computerUse.anyApp.description')}
                onOpen={() => openPlugin(computerPlugin)}
                toggle={{
                  checked: computerPlugin.installed && computerPlugin.enabled,
                  busy: busyPluginId === computerPlugin.id,
                  label: t('settings.computerUse.anyApp.toggleAria'),
                  onToggle: (next) => void toggleComputerPlugin(computerPlugin, next)
                }}
              />
            )}
            {setup.result == null
              ? <SettingsEmptyRow>{t('settings.loading')}</SettingsEmptyRow>
              : browsers.length === 0
                ? <SettingsEmptyRow>{t('settings.chrome.status.noBrowser')}</SettingsEmptyRow>
                : browsers.map(([family, status]) => browserRow(family, status))}
          </>
        )}
      </SettingsGroup>

      {isWindows && <AlwaysAllowedAppsGroup />}

      {browserPlugin && installDialogOpen && (
        <PluginInstallDialog
          plugin={browserPlugin}
          installing={busyPluginId === browserPlugin.id}
          onClose={() => setInstallDialogOpen(false)}
          onInstall={() => {
            void runPluginAction(browserPlugin, async () => {
              if (await turnPluginOn(browserPlugin)) setInstallDialogOpen(false)
            })
          }}
        />
      )}
    </SettingsPanelShell>
  )
}
