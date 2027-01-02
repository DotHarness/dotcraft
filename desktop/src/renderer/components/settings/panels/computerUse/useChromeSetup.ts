import { useCallback, useState } from 'react'

import type { BrowserFamily, BrowserOpenPage, BrowserSetupResult } from '../../../../../shared/chromeSetup'
import { useT } from '../../../../contexts/LocaleContext'
import { useBrowserControlStore } from '../../../../stores/browserControlStore'
import { addToast } from '../../../../stores/toastStore'
import { BROWSER_NAMES, setupResultOk, setupResultText } from './chromeSetup'

export interface BrowserSetupBusy {
  browser: BrowserFamily
  action: 'open' | 'nativeHost'
}

export interface ChromeSetup {
  result: BrowserSetupResult | null
  loading: boolean
  busy: BrowserSetupBusy | null
  reload: () => Promise<void>
  installNativeHost: (browser: BrowserFamily) => Promise<void>
  installExtension: (browser: BrowserFamily) => Promise<boolean>
  openBrowser: (browser: BrowserFamily, page?: BrowserOpenPage) => Promise<void>
}

export function useChromeSetup(): ChromeSetup {
  const t = useT()
  const result = useBrowserControlStore((s) => s.setup)
  const loading = useBrowserControlStore((s) => s.setupLoading)
  const loadSetup = useBrowserControlStore((s) => s.loadSetup)
  const [busy, setBusy] = useState<BrowserSetupBusy | null>(null)

  const reload = useCallback(async (): Promise<void> => {
    try {
      await loadSetup()
    } catch (err) {
      addToast(t('settings.chrome.checkFailed', { error: errorMessage(err) }), 'error')
    }
  }, [loadSetup, t])

  async function installNativeHost(browser: BrowserFamily): Promise<void> {
    if (!window.api.chrome?.installNativeHost) return
    setBusy({ browser, action: 'nativeHost' })
    try {
      const outcome = await window.api.chrome.installNativeHost({ browser })
      if (!setupResultOk(outcome)) {
        throw new Error(setupResultText(outcome, 'error') || setupResultText(outcome, 'stderr') || 'Native host install failed.')
      }
      addToast(t('settings.chrome.nativeHostInstalled'), 'success')
      await reload()
    } catch (err) {
      addToast(t('settings.chrome.nativeHostInstallFailed', { error: errorMessage(err) }), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function openBrowser(browser: BrowserFamily, page?: BrowserOpenPage): Promise<void> {
    if (!window.api.chrome?.openBrowser) return
    const name = BROWSER_NAMES[browser].short
    setBusy({ browser, action: 'open' })
    try {
      const outcome = await window.api.chrome.openBrowser({ browser, page })
      if (!setupResultOk(outcome)) {
        throw new Error(setupResultText(outcome, 'error') || `${BROWSER_NAMES[browser].full} was not found.`)
      }
      addToast(t('settings.chrome.opened', { name }), 'success')
      await reload()
    } catch (err) {
      addToast(t('settings.chrome.openFailed', { name, error: errorMessage(err) }), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function installExtension(browser: BrowserFamily): Promise<boolean> {
    if (!window.api.chrome?.openBrowser) return false
    const name = BROWSER_NAMES[browser].short
    setBusy({ browser, action: 'open' })
    try {
      if (!result?.[browser]?.nativeHost.ok && window.api.chrome.installNativeHost) {
        await window.api.chrome.installNativeHost({ browser }).catch(() => {})
      }
      const outcome = await window.api.chrome.openBrowser({ browser, page: 'install' })
      if (!setupResultOk(outcome)) {
        throw new Error(setupResultText(outcome, 'error') || `${BROWSER_NAMES[browser].full} was not found.`)
      }
      addToast(t('settings.chrome.opened', { name }), 'success')
      await reload()
      return true
    } catch (err) {
      addToast(t('settings.chrome.openFailed', { name, error: errorMessage(err) }), 'error')
      return false
    } finally {
      setBusy(null)
    }
  }

  return { result, loading, busy, reload, installNativeHost, installExtension, openBrowser }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
